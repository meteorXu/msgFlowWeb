#!/bin/bash
# Take a base backup for the point in time recovery.
#
# The nightly dump is a logical backup: it can be restored, but only to the
# moment it was taken. A base backup together with the archived write ahead
# log can be restored to any moment in between, which is what turns "the
# tables were emptied at 09:12" into "restore to 09:11".
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
KEEP="${KEEP:-3}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-msgflow-postgres}"
OWNER_USER="${OWNER_USER:-msgflow}"
MIN_FREE_MB="${MIN_FREE_MB:-2048}"

FREE_MB="$(df -Pm / | awk 'NR==2 { print $4 }')"
if [[ -z "$FREE_MB" || "$FREE_MB" -lt "$MIN_FREE_MB" ]]; then
  echo "ERROR: only ${FREE_MB}MB free on /; a base backup needs about 1500MB"
  echo "       skipping the base backup rather than filling the disk"
  exit 0
fi

STAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="$BACKUP_DIR/base-backup-$STAMP.tar.gz"

# The write ahead log cannot be streamed into a tar on stdout, so the backup
# is written into a directory inside the container and packed there.
docker exec "$POSTGRES_CONTAINER" rm -rf /tmp/base-backup
docker exec "$POSTGRES_CONTAINER" pg_basebackup \
  -U "$OWNER_USER" -D /tmp/base-backup -Ft -z -X stream --checkpoint=fast
docker exec "$POSTGRES_CONTAINER" tar -czf /tmp/base-backup.tar.gz -C /tmp base-backup
docker cp "$POSTGRES_CONTAINER:/tmp/base-backup.tar.gz" "$TARGET"
docker exec "$POSTGRES_CONTAINER" rm -rf /tmp/base-backup /tmp/base-backup.tar.gz

test -s "$TARGET"
sha256sum "$TARGET" | tee "$TARGET.sha256"

ls -dt "$BACKUP_DIR"/base-backup-*.tar.gz 2>/dev/null | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
  echo ">>> removing the older base backup: $old"
  rm -f "$old" "$old.sha256"
done

echo ">>> base backup written: $TARGET"
