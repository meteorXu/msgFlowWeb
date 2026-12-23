#!/usr/bin/env bash
# ============================================================
# msgFlowWeb 磁盘维护 —— Debian / 腾讯云
#
# 为什么要它
# ----------
# 2026-11-03 全站失联过一次：磁盘写满，症状是 nginx 和 sshd 一起失去响应
# （内核还在 accept 连接，但用户态进程卡在写日志上，sshd 连 banner 都不发）。
#
# 写满的原因不是单一因素，是三个都在涨、而且从来没清理过：
#
#   1. Docker 构建缓存 —— 一次完整 Next.js 构建新增十几 GB。
#      原来只在周日清、且只清 7 天前的，缓存会一直堆到磁盘写满。
#   2. 悬空镜像 —— `docker builder prune` **不删镜像**。每次构建把上一个
#      msgflowweb:latest 变成 dangling，又是一个 1~2 GB，一直堆。
#   3. 部署备份与 staging 目录 —— 每次部署留一份完整源码快照和一份 staging
#      拷贝，从来没删过。
#
# 这个脚本做三件事：清理、水位检查、超水位告警。
#
# 用法: disk-maintenance.sh [--dry-run]
# 安装: install -m 755 -o root -g root disk-maintenance.sh /usr/local/sbin/msgflow-disk-maintenance
# ============================================================
set -Eeuo pipefail

BACKUP_ROOT="${BACKUP_ROOT:-/app/backups}"
STAGING_ROOT="${STAGING_ROOT:-/app/.deploy-staging}"
LOG_FILE="${LOG_FILE:-/var/log/msgflow-disk.log}"
TRADING_DIR="${TRADING_DIR:-/app/msgflowtrading}"

# 保留最近几份备份 / staging。3 份足够回滚，多了纯占磁盘。
KEEP_BACKUPS="${KEEP_BACKUPS:-3}"
KEEP_STAGING="${KEEP_STAGING:-3}"

# 磁盘水位（百分比）。超过 WARN 告警，超过 CRIT 升级告警。
WARN_PCT="${WARN_PCT:-85}"
CRIT_PCT="${CRIT_PCT:-92}"

# 单个日志文件超过这个大小就截断（保留最近的部分由 logrotate 负责）。
MAX_LOG_MB="${MAX_LOG_MB:-20}"

# 只删比这更旧的备份/staging。正在进行的部署刚建的备份是唯一的回滚点，
# 万一这个脚本跟部署撞上，不能把它删了。
MIN_AGE_MINUTES="${MIN_AGE_MINUTES:-120}"

old_enough() {
  local path="$1" mtime now
  mtime="$(stat -c %Y "$path" 2>/dev/null || echo 0)"
  [[ "$mtime" == "0" ]] && return 0
  now="$(date +%s)"
  (( (now - mtime) / 60 >= MIN_AGE_MINUTES ))
}

DRY_RUN=0
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=1

log() { printf '[%s] [disk] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*" | tee -a "$LOG_FILE"; }

run() {
  if (( DRY_RUN == 1 )); then
    log "DRY-RUN: $*"
    return 0
  fi
  "$@" >>"$LOG_FILE" 2>&1 || log "命令失败(已忽略): $*"
}

used_pct() {
  # 优先用 df --output（GNU coreutils，Debian 上有）—— 直接点名列，
  # 不依赖表头列数。退化路径按 "%" 定位那一列，
  # 因为不同系统的 df 输出列数并不一致（挂载点名字里带空格就会多出一列）。
  local pct
  if pct="$(df --output=pcent / 2>/dev/null | tail -1 | tr -d ' %')" && [[ "$pct" =~ ^[0-9]+$ ]]; then
    printf '%s' "$pct"
    return
  fi
  df -P / | awk 'NR>1 { for (i=1;i<=NF;i++) if ($i ~ /%/) { gsub("%","",$i); print $i; exit } }'
}

used_human() {
  # df --output 本身不带 -h 的单位，必须同时给 -h，否则出来是 1K-blocks 的裸数字。
  if df -h --output=size,used,pcent / >/dev/null 2>&1; then
    df -h --output=size,used,pcent / | tail -1 | awk '{print $1"/"$2" ("$3")"}'
    return
  fi
  df -h / | awk 'NR>1 {
    n = 0;
    for (i = 1; i <= NF; i++) if ($i ~ /^[0-9.]+[KMGTP]$/) { n++; if (n == 1) sz = $i; if (n == 2) us = $i }
    if (sz != "") for (i = 1; i <= NF; i++) if ($i ~ /%/) { printf "%s/%s (%s)\n", us, sz, $i; exit }
  }'
}

# ------------------------------------------------------------
# 1. 清理
# ------------------------------------------------------------
log "开始清理"

# 构建缓存：一次完整构建十几 GB，是最大的单块。
run docker builder prune -af

# 悬空镜像：builder prune 不管这个。不带 -a 的 prune 只删 dangling，
# 而每次构建的旧 msgflowweb:latest 正是 dangling —— 所以这里要 -a，
# 但正在被容器使用的镜像（含 msgflowweb:latest）不会被删。
run docker image prune -af

# /opt/msgflow is the retired pre-migration tree.  systemd and nginx now run
# from /app, but this directory still holds 3.1G of old source snapshots and
# backup copies on the same root disk.  Keep the audit backups and its four
# protected dumps; remove only explicitly named legacy siblings and the
# obsolete msgFlowWeb snapshot directories inside backups.
AUDIT_BACKUP_DIR="${AUDIT_BACKUP_DIR:-/opt/msgflow/backups}"
PROTECTED_SIGNAL_DUMPS=(
  msgflow-2026-12-13-0330.dump
  msgflow-2026-12-21-0330.dump
  msgflow-2026-12-22-0330.dump
  msgflow-2026-12-23-0330.dump
)
if [[ -d "${AUDIT_BACKUP_DIR%/backups}" ]]; then
  OPT_ROOT="${AUDIT_BACKUP_DIR%/backups}"
  for entry in "msgFlowWeb.deploy-test" "msgflowweb.env" "shared_tmp" "disabled-cron" "msgflowtrading_old" "releases" "msgFlowWeb"; do
    target="$OPT_ROOT/$entry"
    [[ -e "$target" ]] || continue
    log "删除退役的 /opt/msgflow 残留: $target"
    run rm -rf "$target"
  done
  while IFS= read -r -d '' target; do
    log "删除退役的 /opt/msgflow 历史快照: $target"
    run rm -rf "$target"
  done < <(
    find "$OPT_ROOT" -mindepth 1 -maxdepth 1       -type d \( -name 'msgFlowWeb.prev*' -o -name 'msgFlowWeb.backup*' \)       -print0 2>/dev/null
  )
  while IFS= read -r -d '' target; do
    log "删除退役的 /opt/msgflow 环境备份: $target"
    run rm -rf "$target"
  done < <(
    find "$OPT_ROOT" -mindepth 1 -maxdepth 1       -type f -name 'msgflowweb.env.backup*'       -print0 2>/dev/null
  )
  while IFS= read -r -d '' target; do
    log "删除退役的 /opt/msgflow 环境备份: $target"
    run rm -rf "$target"
  done < <(
    find "$OPT_ROOT" -mindepth 1 -maxdepth 1       -type f -name 'msgflowweb.env.bak*'       -print0 2>/dev/null
  )
fi

if [[ -d "$AUDIT_BACKUP_DIR" ]]; then
  while IFS= read -r -d '' target; do
    log "删除退役的旧 Web 备份: $target"
    run rm -rf "$target"
  done < <(
    find "$AUDIT_BACKUP_DIR" -mindepth 1 -maxdepth 1       -type d -name 'msgFlowWeb-*' -print0 2>/dev/null
  )
  while IFS= read -r -d '' target; do
    keep=0
    for dump in "${PROTECTED_SIGNAL_DUMPS[@]}"; do
      [[ "$(basename "$target")" == "$dump" ]] && keep=1
    done
    (( keep == 1 )) && continue
    log "删除退役的旧数据库快照: $target"
    run rm -rf "$target"
  done < <(
    find "$AUDIT_BACKUP_DIR" -mindepth 1 -maxdepth 1       -type f -name '*.dump*' -print0 2>/dev/null
  )
fi

# /app/shared_tmp is a temporary corpus handoff, not a backup area.  Files
# older than one day are safe to remove; current jobs write atomically.
if [[ -d /app/shared_tmp ]]; then
  log "清理 /app/shared_tmp 中超过 1 天的临时文件"
  if (( DRY_RUN == 1 )); then
    log "DRY-RUN: find /app/shared_tmp -mindepth 1 -maxdepth 1 -type f -mtime +0 -delete"
  else
    find /app/shared_tmp -mindepth 1 -maxdepth 1 -type f -mtime +0 -delete
  fi
fi

# Stage checkouts: web-* and the bare <sha> directories are separate deploy
# layouts.  Keep the newest web copy and never delete the Trading staging
# whose basename matches the currently running .deployed_commit.  Any other
# stale bare-sha directory is a completed deployment remnant and is removable.
if [[ -d "$STAGING_ROOT" ]]; then
  ACTIVE_TRADING_SHA=""
  if [[ -f "$TRADING_DIR/.deployed_commit" ]]; then
    ACTIVE_TRADING_SHA="$(tr -d '\r\n' < "$TRADING_DIR/.deployed_commit" 2>/dev/null || true)"
  fi
  while IFS= read -r -d '' target; do
    if [[ -n "$ACTIVE_TRADING_SHA" && "$(basename "$target")" == "$ACTIVE_TRADING_SHA" ]]; then
      log "保留当前 Trading staging: $target"
      continue
    fi
    if ! old_enough "$target"; then log "跳过(刚创建，可能是进行中部署的回滚点): $target"; continue; fi
    log "删除旧 Trading staging: $target"
    run rm -rf "$target"
  done < <(
    find "$STAGING_ROOT" -mindepth 1 -maxdepth 1 -type d \
      -regextype posix-extended -regex '.*/[0-9a-f]{40}' -print0 2>/dev/null
  )

  while IFS= read -r -d '' target; do
    if ! old_enough "$target"; then log "跳过(刚创建，可能是进行中部署的回滚点): $target"; continue; fi
    log "删除旧 web staging: $target"
    run rm -rf "$target"
  done < <(
    find "$STAGING_ROOT" -mindepth 1 -maxdepth 1 -type d -name 'web-*' -printf '%T@ %p\0' 2>/dev/null |
      sort -z -nr |
      tail -z -n +$((KEEP_STAGING + 1)) |
      cut -z -d' ' -f2-
  )
fi
# Trading retains per-day logs.  Current files stay open by the consumers, so
# only closed, dated files older than the retention window are compressed or
# removed.  Never mass-delete task_*_today files while consumers still append.
if [[ -d "$TRADING_DIR/logs" ]]; then
  TRADING_LOGS_KEEP_DAYS="${TRADING_LOGS_KEEP_DAYS:-7}"
  TRADING_LOGS_COMPRESS_DAYS="${TRADING_LOGS_COMPRESS_DAYS:-2}"
  if (( DRY_RUN == 1 )); then
    log "DRY-RUN: gzip Trading logs older than ${TRADING_LOGS_COMPRESS_DAYS} days and prune compressed files older than ${TRADING_LOGS_KEEP_DAYS} days"
  else
    find "$TRADING_DIR/logs" -mindepth 1 -maxdepth 1 -type f \
      -name '*.log' -mtime +"$TRADING_LOGS_COMPRESS_DAYS" ! -name '*.gz' \
      -exec gzip -9 -f {} + 2>/dev/null || true
    find "$TRADING_DIR/logs" -mindepth 1 -maxdepth 1 -type f \
      -name '*.log.gz' -mtime +"$TRADING_LOGS_KEEP_DAYS" \
      -delete -printf 'deleted old Trading log: %p\n' 2>/dev/null | tee -a "$LOG_FILE" || true
    find "$TRADING_DIR/logs" -mindepth 1 -maxdepth 1 -type f \
      \( -name '*.jsonl' -o -name '*.txt' \) -mtime +"$TRADING_LOGS_KEEP_DAYS" \
      -delete -printf 'deleted old Trading artifact: %p\n' 2>/dev/null | tee -a "$LOG_FILE" || true
  fi
fi

# Old cron backups are maintenance debt: cron warns about every .bak file in
# /etc/cron.d.  Keep the live file and the explicitly disabled backup record.
if [[ -d /etc/cron.d ]]; then
  while IFS= read -r -d '' target; do
    base="$(basename "$target")"
    [[ "$base" == "msgflow-cron" || "$base" == "msgflow-backup.disabled-20261224" ]] && continue
    log "删除旧 cron 备份: $target"
    run rm -rf "$target"
  done < <(
    find /etc/cron.d -mindepth 1 -maxdepth 1 -type f       \( -name 'msgflow*.bak*' -o -name 'msgflow.disabled.*' \) -print0 2>/dev/null
  )
fi

# 部署备份：每次部署一份完整源码快照。
#
# 两套备份的层级不一样，不能混在一个 ls 里 —— /app/backups/trading-deploy 是
# trading-deploy/<时间戳>/ 的**父目录**，把它当兄弟目录删会把整个 trading
# 备份目录连同里面所有备份一次删光。所以分开处理，且只删具体的时间戳子目录。
if [[ -d "$BACKUP_ROOT" ]]; then
  while IFS= read -r old; do
    [[ -n "$old" ]] || continue
    if ! old_enough "$old"; then log "跳过(刚创建，可能是进行中部署的回滚点): $old"; continue; fi
    log "删除旧 web 部署备份: $old"
    run rm -rf "$old"
  done < <(ls -dt "$BACKUP_ROOT"/deploy-* 2>/dev/null | tail -n "+$((KEEP_BACKUPS + 1))")

  while IFS= read -r old; do
    [[ -n "$old" ]] || continue
    if ! old_enough "$old"; then log "跳过(刚创建，可能是进行中部署的回滚点): $old"; continue; fi
    log "删除旧 trading 部署备份: $old"
    run rm -rf "$old"
  done < <(ls -dt "$BACKUP_ROOT"/trading-deploy/*/ 2>/dev/null | tail -n "+$((KEEP_BACKUPS + 1))")
fi


# 大日志文件：cron 日志和采集侧的任务日志都是只追加、从不轮转的。
for f in /var/log/msgflow-cron.log /var/log/msgflow_webhook.log /var/log/msgflow-docker-prune.log; do
  [[ -f "$f" ]] || continue
  size_mb=$(( $(stat -c%s "$f" 2>/dev/null || echo 0) / 1024 / 1024 ))
  if (( size_mb > MAX_LOG_MB )); then
    log "截断日志 $f（${size_mb}MB > ${MAX_LOG_MB}MB）"
    run truncate -s 0 "$f"
  fi
done


# ------------------------------------------------------------
# 2. 水位检查
# ------------------------------------------------------------
PCT="$(used_pct)"
USED="$(used_human)"
log "磁盘使用: $USED"

# 顺带把占用最大的几块打出来，方便判断是谁在长。
{
  echo "--- 占用明细 ---"
  docker system df 2>&1 | grep -E "Build Cache|Images|Containers|Local Volumes"
  du -sh "$BACKUP_ROOT" "$STAGING_ROOT" 2>/dev/null
} >>"$LOG_FILE" 2>&1 || true

# ------------------------------------------------------------
# 2.5 定时任务健康检查
# ------------------------------------------------------------
# cron 文件里语法错一个字符，cron 会把**整个文件**忽略掉，
# 而且只往 syslog 写一行 —— 没有任何告警。
#
# 2026-11-09 就是这么停了一整天：小时字段写成 "15/3"，
# Debian 的 cron(Vixie) 只在分钟字段认步进写法，小时字段的 "起点/步长" 不认，
# 于是报 "bad hour" 并忽略整个 /etc/cron.d/msgflow-cron。
# 结果复盘、词云、研报摘要、消息归档全停，/recap 一直显示 11-06 那份空报告，
# 没有任何一个页面或日志提示过。
#
# 这里查两件事：
#   1. cron 日志是不是新鲜的 —— 词云每 5 分钟跑一次，不新鲜就是没在跑
#   2. journal 里有没有 cron 拒绝 msgflow-cron 的记录（给出具体原因）
CRON_LOG="${CRON_LOG:-/var/log/msgflow-cron.log}"
CRON_STALE_MINUTES="${CRON_STALE_MINUTES:-180}"
CRON_PROBLEMS=()

if [[ -f "$CRON_LOG" ]]; then
  cron_mtime="$(stat -c %Y "$CRON_LOG" 2>/dev/null || echo 0)"
  cron_age_min=$(( ( $(date +%s) - cron_mtime ) / 60 ))
  if (( cron_age_min > CRON_STALE_MINUTES )); then
    CRON_PROBLEMS+=("cron 日志 ${cron_age_min} 分钟没有更新（${CRON_LOG}）—— 词云每 5 分钟跑一次，正常不会超过 10 分钟")
  fi
else
  CRON_PROBLEMS+=("找不到 cron 日志 ${CRON_LOG}")
fi

if command -v journalctl >/dev/null 2>&1; then
  cron_err="$(journalctl -u cron --since '24 hours ago' --no-pager 2>/dev/null \
    | grep -i 'msgflow-cron' | grep -iE 'error|bad' | tail -2 || true)"
  if [[ -n "$cron_err" ]]; then
    CRON_PROBLEMS+=("cron 拒绝过 /etc/cron.d/msgflow-cron：$(echo "$cron_err" | tail -1)")
  fi
fi

if (( ${#CRON_PROBLEMS[@]} > 0 )); then
  log "定时任务异常: ${CRON_PROBLEMS[*]}"
else
  log "定时任务检查: cron 正常"
fi

# ------------------------------------------------------------
# 3. 告警
# ------------------------------------------------------------
notify_disk() {
  local level="$1" text="$2"
  log "${level}: ${text}"
  # 复用采集侧的飞书通知通道（lark-cli + sync_config.json 里的 notify_user_id）。
  # 两套代码在同一台机器上，直接 import 即可。
  if [[ -d "$TRADING_DIR" ]] && [[ -f "$TRADING_DIR/notifier.py" ]]; then
    python3 - "$level" "$text" <<'PYEOF' || log "告警发送失败(不影响清理结果)"
import json
import pathlib
import sys

level, text = sys.argv[1], sys.argv[2]
base = pathlib.Path("/app/msgflowtrading")
try:
    sys.path.insert(0, str(base))
    from notifier import send_notify
    cfg = json.loads((base / "sync_config.json").read_text(encoding="utf-8"))
    uid = str(cfg.get("notify_user_id") or "").strip()
    if not uid:
        raise SystemExit("no notify_user_id")
    send_notify(str(base), f"{level}\n\n{text}", [uid])
except Exception as exc:
    print(f"notify failed: {type(exc).__name__}: {exc}", file=sys.stderr)
    raise SystemExit(1)
PYEOF
  fi
}

# 定时任务停摆比磁盘告警更致命 —— 复盘、词云、研报摘要全靠它，先报。
if (( ${#CRON_PROBLEMS[@]} > 0 )); then
  notify_disk "🔴 msgFlow 定时任务异常" \
    "生产机的 cron 任务可能已经停了：
$(printf '%s\n' "${CRON_PROBLEMS[@]}" | sed 's/^/· /')

如果 cron 文件被忽略了，/etc/cron.d/msgflow-cron 里**所有**任务都会停
（复盘、词云、研报摘要、消息归档）。查 syslog 里的 'bad hour' / 'Syntax error'，
注意 Debian 的 cron 不认小时字段的 '起点/步长' 写法（要写成显式列表）。"
elif [[ -n "$PCT" ]] && (( PCT >= CRIT_PCT )); then
  notify_disk "🔴 磁盘严重不足 ${PCT}%" \
    "msgFlow 主机根分区已用 ${PCT}%（${USED}）。已自动清理构建缓存/悬空镜像/旧备份，若仍偏高请尽快扩容或检查是否有进程在持续写日志。"
elif [[ -n "$PCT" ]] && (( PCT >= WARN_PCT )); then
  notify_disk "🟡 磁盘水位偏高 ${PCT}%" \
    "msgFlow 主机根分区已用 ${PCT}%（${USED}）。已自动清理构建缓存/悬空镜像/旧备份。"
fi

log "清理完成"
