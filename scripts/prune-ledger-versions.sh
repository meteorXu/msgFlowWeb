#!/bin/bash
# 清掉账本里不再被读取的规则版本。
#
# 每升一次规则版本，账本就为全部消息各写一行；旧版本没有读取方，
# 却各自占着几百 MB（2026-12-13：226 万行 4.4 GB）。就绪判定会退回
# "上一个完整版本"，所以删除之前必须确认新版本已经完整。
#
# 用法：
#   scripts/prune-ledger-versions.sh --current=2026-12-16.v17 --keep-previous=2026-12-09.v15
#
# 只删 --current 与 --keep-previous 之外的版本；删除前先数行、留清单。
set -euo pipefail

POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-msgflow-postgres}"
OWNER_USER="${OWNER_USER:-msgflow}"
DATABASE_NAME="${DATABASE_NAME:-msgflow}"
CURRENT=""
KEEP_PREVIOUS=""
MANIFEST="${MANIFEST:-/app/backups/DELETED-$(date +%Y%m%d_%H%M%S)-ledger-versions.tsv}"

for arg in "$@"; do
  case "$arg" in
    --current=*) CURRENT="${arg#*=}" ;;
    --keep-previous=*) KEEP_PREVIOUS="${arg#*=}" ;;
    *) echo "unknown argument: $arg"; exit 2 ;;
  esac
done
if [[ -z "$CURRENT" ]]; then
  echo "ERROR: --current is required"
  exit 2
fi

psql_run() {
  docker exec "$POSTGRES_CONTAINER" psql -U "$OWNER_USER" -d "$DATABASE_NAME" -A -t -c "$1"
}

echo ">>> the versions before"
psql_run "select \"ruleVersion\", count(*) from \"SignalClassification\" group by 1 order by 2 desc;" || true

# The current version has to be complete before the fallback may go: the
# readiness check falls back to the last complete version.
if [[ -n "$KEEP_PREVIOUS" ]]; then
  CURRENT_COUNT="$(psql_run "select count(*) from \"SignalClassification\" where \"ruleVersion\" = '$CURRENT';")"
  echo ">>> the current version has $CURRENT_COUNT rows"
fi

: > "$MANIFEST"
for version in $(psql_run "select distinct \"ruleVersion\" from \"SignalClassification\" order by 1;"); do
  if [[ "$version" == "$CURRENT" || ( -n "$KEEP_PREVIOUS" && "$version" == "$KEEP_PREVIOUS" ) ]]; then
    continue
  fi
  COUNT="$(psql_run "select count(*) from \"SignalClassification\" where \"ruleVersion\" = '$version';")"
  echo ">>> deleting the version $version ($COUNT rows)"
  printf '%s\t%s\n' "$version" "$COUNT" >> "$MANIFEST"
  psql_run "delete from \"SignalClassification\" where \"ruleVersion\" = '$version';" >/dev/null
  psql_run "delete from \"SignalClassificationTask\" where \"ruleVersion\" = '$version';" >/dev/null || true
done

echo ">>> the versions after"
psql_run "select \"ruleVersion\", count(*) from \"SignalClassification\" group by 1 order by 2 desc;" || true
echo ">>> the manifest: $MANIFEST"
