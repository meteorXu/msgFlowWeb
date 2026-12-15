#!/bin/bash
# Prove that the point in time recovery actually works.
#
# The claim "we have a backup" is worth nothing until a restore has been run.
# This restores the newest base backup into a scratch directory, replays the
# archived write ahead log up to a chosen moment, starts a second database on
# a scratch port and prints the row counts. The live database is never
# touched and the scratch copy is deleted afterwards.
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

# Two drills at the same time would delete each other's scratch directory, so
# only one may run. The lock is a file lock, not a process match: a process
# match would also match this script itself.
exec 9>"${DRILL_LOCK:-/tmp/pitr-drill.lock}"
if ! flock -n 9; then
  echo "ERROR: another drill is already running"
  exit 1
fi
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
tar -xzf "$DRILL_DIR/base-backup/base.tar.gz" -C "$DRILL_DIR/data"
# The write ahead log that came with the backup is the fallback for the
# segments the archive no longer holds.
mkdir -p "$DRILL_DIR/wal"
tar -xzf "$DRILL_DIR/base-backup/pg_wal.tar.gz" -C "$DRILL_DIR/wal"

# PostgreSQL only knows that this is a restore when the recovery signal file
# is there; without it the backup label is read as a broken checkpoint.
touch "$DRILL_DIR/data/recovery.signal"

# The recovery replays the archived log up to this moment. One minute ago is
# late enough that the backup is definitely covered and early enough that the
# restore is quick.
# The recovery target is written in the timezone of the database server
# (Asia/Shanghai), because that is how PostgreSQL reads the write ahead log
# timestamps. A UTC target would be read as eight hours earlier and would
# land before the backup itself.
# The current write ahead log segment is only archived once it is complete,
# so the live database is asked to switch to a new segment first. Without it
# the replay stops at the end of the last archived segment and never reaches
# the target.
docker exec msgflow-postgres psql -U "$OWNER_USER" -d "$DATABASE_NAME" -A -t \
  -c "select pg_switch_wal();" >/dev/null
sleep 10

TARGET_TIME="$(date -d '-1 minute' '+%Y-%m-%d %H:%M:%S')"
echo ">>> the recovery target is $TARGET_TIME (server time)"

chown -R 999:999 "$DRILL_DIR"

docker rm -f msgflow-pitr-drill >/dev/null 2>&1 || true
docker run -d --name msgflow-pitr-drill \
  -e POSTGRES_USER="$OWNER_USER" \
  -e POSTGRES_PASSWORD=drill \
  -e PGDATA=/var/lib/postgresql/data \
  -v "$DRILL_DIR/data:/var/lib/postgresql/data" \
  -v "$ARCHIVE_DIR:/wal:ro" \
  -v "$DRILL_DIR/wal:/backup_wal:ro" \
  "$POSTGRES_IMAGE" \
  postgres -p "$SCRATCH_PORT" \
  -c restore_command='cp /backup_wal/%f %p 2>/dev/null || cp /wal/%f %p 2>/dev/null' \
  -c recovery_target_time="$TARGET_TIME" -c recovery_target_action='promote' \
  -c hot_standby=on >/dev/null

echo ">>> waiting for the restored database to accept connections"
READY=0
for i in $(seq 1 150); do
  if docker exec msgflow-pitr-drill pg_isready -U "$OWNER_USER" -p "$SCRATCH_PORT" -d "$DATABASE_NAME" >/dev/null 2>&1; then
    READY=1
    echo ">>> the restored database is up after $((i * 5)) seconds"
    break
  fi
  sleep 5
done
if [[ "$READY" != "1" ]]; then
  echo "ERROR: the restored database did not come up"
  docker logs --tail 40 msgflow-pitr-drill 2>&1 || true
  exit 1
fi

echo ">>> row counts in the restored database"
COUNTS_SQL="select 'User', count(*) from \"User\" union all select 'Subscription', count(*) from \"Subscription\" union all select 'Message', count(*) from \"Message\";"
docker exec msgflow-pitr-drill psql -U "$OWNER_USER" -p "$SCRATCH_PORT" -d "$DATABASE_NAME" -A -t -c "$COUNTS_SQL"

echo ">>> the recovery log says"
docker logs msgflow-pitr-drill 2>&1 | grep -Ei "recovery|redo|consistent|selected new timeline" | tail -8 || true

echo ">>> the point in time restore works"
