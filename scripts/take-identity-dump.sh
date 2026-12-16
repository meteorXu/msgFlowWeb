#!/bin/bash
# A small dump of the data that cannot be collected again.
#
# The messages can be collected from the source a second time; the users,
# the subscriptions, the points, the settings and the paper trading books
# cannot. This dump is a few megabytes, so it can be copied off the server
# every night, while the full base backup (1.4 GB) is copied once a month.
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
KEEP="${KEEP:-7}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-msgflow-postgres}"
OWNER_USER="${OWNER_USER:-msgflow}"
DATABASE_NAME="${DATABASE_NAME:-msgflow}"

STAMP="$(date +%Y%m%d_%H%M%S)"
TARGET="$BACKUP_DIR/identity-$STAMP.dump"

docker exec "$POSTGRES_CONTAINER" pg_dump -U "$OWNER_USER" -d "$DATABASE_NAME" -Fc \
  -t User -t Admin -t Subscription -t ChannelStar -t PointsHistory \
  -t RegistrationCode -t SystemSettings \
  -t PaperSignal -t PaperOrder -t PaperTrade -t PaperPosition -t PaperLot \
  > "$TARGET"

test -s "$TARGET"
sha256sum "$TARGET" | tee "$TARGET.sha256"

ls -dt "$BACKUP_DIR"/identity-*.dump 2>/dev/null | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
  echo ">>> removing the older identity dump: $old"
  rm -f "$old" "$old.sha256"
done

echo ">>> identity dump written: $TARGET"
