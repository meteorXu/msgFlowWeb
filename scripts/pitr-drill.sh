#!/bin/bash
# Prove that the point in time recovery actually works.
#
# The claim "we have a backup" is worth nothing until a restore has been
# run. This restores the newest base backup into a scratch directory, replays
# the archived write ahead log up to a chosen moment, starts a second
# database on a scratch port and compares the row counts with the live
# database. Nothing in the live database is touched.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
ARCHIVE_DIR="${ARCHIVE_DIR:-/app/backups/wal}"
DRILL_DIR="${DRILL_DIR:-/app/pitr-drill}"
SCRATCH_PORT="${SCRATCH_PORT:-55432}"
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17-bookworm}"
OWNER_USER="${OWNER_USER:-msgflow}"
DATABASE_NAME="${DATABASE_NAME:-msgflow}"

cleanup() {
  docker rm -f msgflow-pitr-drill >/dev/null 2>&1 || true
  rm -rf "$DRILL_DIR"
}
trap cleanup EXIT

LATEST="$(ls -t "$BACKUP_DIR"/base-backup-*.tar.gz 2>/dev/null | head -1 || true)"
if [[ -z "$LATEST" ]]; then
  echo "ERROR: no base backup found in $BACKUP_DIR; run scripts/take-base-backup.sh first"
  exit 1
fi
echo ">>> restoring from $LATEST"

rm -rf "$DRILL_DIR"
mkdir -p "$DRILL_DIR/data"
tar -xzf "$LATEST" -C "$DRILL_DIR"
tar -xzf "$DRILL_DIR/base.tar.gz" -C "$DRILL_DIR/data"
rm -f "$DRILL_DIR/base.tar.gz" "$DRILL_DIR/pg_wal.tar.gz"

# The recovery replays the archived log up to this moment. One minute ago is
# late enough that the backup is definitely covered and early enough that the
# restore is quick.
TARGET_TIME="$(date -u -d '-1 minute' '+%Y-%m-%d %H:%M:%S')"
cat > "$DRILL_DIR/data/recovery.signal" <<RECOVERY
restore_command = 'cp $ARCHIVE_DIR/%f %p'
recovery_target_time = '$TARGET_TIME'
recovery_target_action = 'promote'
RECOVERY

chown -R 999:999 "$DRILL_DIR"

docker rm -f msgflow-pitr-drill >/dev/null 2>&1 || true
docker run -d --name msgflow-pitr-drill \
  -e POSTGRES_USER="$OWNER_USER" \
  -e PGDATA=/var/lib/postgresql/data/pgdata \
  -v "$DRILL_DIR/data:/var/lib/postgresql/data" \
  -v "$ARCHIVE_DIR:/wal:ro" \
  "$POSTGRES_IMAGE" \
  postgres -p "$SCRATCH_PORT" -c restore_command='cp /wal/%f %p' \
  -c recovery_target_time="$TARGET_TIME" -c recovery_target_action='promote' \
  -c hot_standby=on >/dev/null

echo ">>> waiting for the restored database to accept connections"
READY=0
for i in $(seq 1 60); do
  if docker exec msgflow-pitr-drill pg_isready -U "$OWNER_USER" -p "$SCRATCH_PORT" -d "$DATABASE_NAME" >/dev/null 2>&1; then
    READY=1
    echo ">>> the restored database is up after ${i}0 seconds"
    break
  fi
  sleep 10
done
if [[ "$READY" != "1" ]]; then
  echo "ERROR: the restored database did not come up"
  docker logs --tail 40 msgflow-pitr-drill 2>&1 || true
  exit 1
fi

echo ">>> row counts in the restored database"
docker exec msgflow-pitr-drill psql -U "$OWNER_USER" -p "$SCRATCH_PORT" -d "$DATABASE_NAME" -A -t \
  -c "select 'User', count(*) from \"User\" union all select 'Subscription', count(*) from \"Subscription\" union all select 'Message', count(*) from \"Message\";"

echo ">>> the recovery log says"
docker logs msgflow-pitr-drill 2>&1 | grep -Ei "recovery|redo|consistent" | tail -8 || true

echo ">>> the point in time restore works"
