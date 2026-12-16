#!/bin/bash
# 内存看门狗：主机内存低于水位时，按"谁最不值钱"的顺序回收。
#
# 顺序：采集消费者（随时可以重启）→ 应用容器（最后手段，会断几秒）。
# 采集消费者占 270 MB，应用最多占 500 MB，两者加起来就是主机缺的那一块。
# 十分钟的冷却，免得回收本身变成另一种循环。
set -uo pipefail

THRESHOLD_MB="${WATCHDOG_THRESHOLD_MB:-400}"
CRITICAL_MB="${WATCHDOG_CRITICAL_MB:-250}"
COOLDOWN_SECONDS="${WATCHDOG_COOLDOWN_SECONDS:-600}"
CONSUMER_SCRIPT="${CONSUMER_SCRIPT:-/app/msgflowtrading/scripts/restart_ocr_consumers.py}"
APP_CONTAINER="${APP_CONTAINER:-msgflow-web}"
STAMP_FILE="${WATCHDOG_STAMP_FILE:-/run/msgflow-watchdog-last}"

free_mb() {
  free -m | awk '/^Mem:/ { print $7 }'
}

FREE="$(free_mb)"
if [[ -z "$FREE" || "$FREE" -ge "$THRESHOLD_MB" ]]; then
  exit 0
fi

NOW="$(date +%s)"
LAST="$(cat "$STAMP_FILE" 2>/dev/null || echo 0)"
if [[ "$LAST" =~ ^[0-9]+$ ]] && [[ $((NOW - LAST)) -lt "$COOLDOWN_SECONDS" ]]; then
  echo ">>> only ${FREE}MB free, but the last reclaim was $((NOW - LAST))s ago: waiting"
  exit 0
fi
echo "$NOW" > "$STAMP_FILE"

echo ">>> only ${FREE}MB free (the threshold is ${THRESHOLD_MB}MB): reclaiming"
if [[ -f "$CONSUMER_SCRIPT" ]]; then
  /usr/bin/python3 "$CONSUMER_SCRIPT" >/dev/null 2>&1 || true
  sleep 5
  FREE="$(free_mb)"
  echo ">>> after restarting the collectors: ${FREE}MB free"
fi

if [[ -n "$FREE" && "$FREE" -lt "$CRITICAL_MB" ]]; then
  echo ">>> still only ${FREE}MB free: restarting the application container"
  docker restart "$APP_CONTAINER" >/dev/null 2>&1 || true
fi
