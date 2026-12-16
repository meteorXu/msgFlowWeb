#!/bin/bash
# 重活锁：同一时刻只让一个吃内存的活儿跑。
#
# 这台机器只有 1.9 GB 内存。盘中汇总（LLM）、模拟盘重建、词云、归档、
# 全量重分类、基础备份，任何两个撞在一起都可能把主机推到 OOM。
#
# 两级锁：
#   共享（--shared）：盘中汇总、研报汇总、日报 —— 重要，等锁（最多
#                     --wait 秒），可以互相并行。
#   独占（--exclusive）：其它重活 —— 拿不到锁就跳过这一轮，下一轮再来。
#
# 用法：
#   scripts/heavy-job-run.sh --shared --wait=300 <命令...>
#   scripts/heavy-job-run.sh --exclusive <命令...>
set -uo pipefail

LOCK_FILE="${HEAVY_JOB_LOCK:-/run/msgflow-heavy.lock}"
MODE="exclusive"
WAIT="0"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --shared) MODE="shared"; shift ;;
    --exclusive) MODE="exclusive"; shift ;;
    --wait=*) WAIT="${1#*=}"; shift ;;
    --) shift; break ;;
    *) break ;;
  esac
done

if [[ $# -eq 0 ]]; then
  echo "usage: heavy-job-run.sh [--shared|--exclusive] [--wait=SECONDS] <command...>"
  exit 2
fi

mkdir -p "$(dirname "$LOCK_FILE")"
if [[ "$MODE" == "shared" ]]; then
  FLOCK_ARGS=(-s -w "$WAIT")
else
  FLOCK_ARGS=(-x -n)
fi

# The marker tells "the command ran" apart from "the lock was not free":
# flock returns 1 in both cases.
MARKER="$(mktemp)"
# The marker must not exist before the command runs: it is what tells "the
# command ran" apart from "the lock was not free".
rm -f "$MARKER"
trap 'rm -f "$MARKER"' EXIT
if flock "${FLOCK_ARGS[@]}" "$LOCK_FILE" bash -c 'touch "$0"; exec "$@"' "$MARKER" "$@"; then
  exit 0
fi
if [[ -f "$MARKER" ]]; then
  echo ">>> the job failed with the lock held"
  exit 1
fi
if [[ "$MODE" == "shared" ]]; then
  echo ">>> another heavy job held the lock for longer than ${WAIT}s: skipping this round"
else
  echo ">>> another heavy job is running: skipping this round"
fi
exit 0
