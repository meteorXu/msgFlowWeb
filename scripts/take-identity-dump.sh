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
TEMP="$TARGET.tmp"

# The backup directory may be absent on a fresh host. Create it before the
# shell opens the temporary output file, otherwise redirection fails first.
install -d "$BACKUP_DIR"

# PostgreSQL folds unquoted identifiers to lower case. The Prisma tables are
# mixed-case ("User", "PaperSignal", ...), so every table pattern handed to
# pg_dump must keep its double quotes; -t User silently becomes -t user and
# matches nothing, which used to leave a zero-byte dump behind.
cleanup() { rm -f "$TEMP"; }
trap cleanup EXIT

docker exec "$POSTGRES_CONTAINER" pg_dump -U "$OWNER_USER" -d "$DATABASE_NAME" -Fc \
  -t '"User"' -t '"Admin"' -t '"Subscription"' -t '"ChannelStar"' -t '"PointsHistory"' \
  -t '"RegistrationCode"' -t '"SystemSettings"' \
  -t '"PaperSignal"' -t '"PaperOrder"' -t '"PaperTrade"' -t '"PaperPosition"' -t '"PaperLot"' \
  > "$TEMP"

test -s "$TEMP"
# Verify the archive is readable before publishing it as a backup. A file can
# be non-empty yet still not be a restorable PostgreSQL custom-format dump.
docker exec -i "$POSTGRES_CONTAINER" pg_restore --list < "$TEMP" >/dev/null
mv -f "$TEMP" "$TARGET"
trap - EXIT

sha256sum "$TARGET" > "$TARGET.sha256"

# Rotate only verified, non-empty dumps. Zero-byte files are the only surviving
# evidence of the 12-17..12-23 dumping defect and must not be rotated away.
count=0
while IFS= read -r old; do
  [[ -n "$old" ]] || continue
  [[ -s "$old" ]] || continue
  count=$((count + 1))
  if (( count > KEEP )); then
    echo ">>> removing the older identity dump: $old"
    rm -f "$old" "$old.sha256"
  fi
done < <(ls -dt "$BACKUP_DIR"/identity-*.dump 2>/dev/null || true)

echo ">>> identity dump written: $TARGET"
