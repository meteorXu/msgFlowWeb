#!/bin/bash
# Take a database dump before a migration.
#
# The database is 3.3 GB and a compressed dump of it measures 402 MB, while
# the volume has less than 14 GB free, so a dump per deploy would fill the disk
# within a day. The dump is therefore taken only when a migration is actually
# pending, the disk is checked first, and only the last two dumps are kept.
#
# Usage:
#   scripts/take-migration-dump.sh            # dump only when a migration is pending
#   scripts/take-migration-dump.sh --force    # always dump (operational recovery)
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
MIN_FREE_MB="${MIN_FREE_MB:-2048}"
KEEP="${KEEP:-2}"
ENV_FILE="${ENV_FILE:-/app/msgflowweb.env}"
COMPOSE_FILE="${COMPOSE_FILE:-/app/msgFlowWeb/deploy/debian/docker-compose.yml}"
POSTGRES_CONTAINER="${POSTGRES_CONTAINER:-msgflow-postgres}"
OWNER_USER="${OWNER_USER:-msgflow}"
DATABASE_NAME="${DATABASE_NAME:-msgflow}"

COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE")

if [[ "${1:-}" != "--force" ]]; then
  STATUS="$("${COMPOSE[@]}" run --rm --no-deps -T app ./node_modules/.bin/prisma migrate status < /dev/null 2>&1 || true)"
  if ! printf '%s' "$STATUS" | grep -Eq 'have not yet been applied'; then
    echo ">>> no migration pending: no database dump needed"
    exit 0
  fi
  echo ">>> a migration is pending: taking a database dump first"
fi

FREE_MB="$(df -Pm / | awk 'NR==2 { print $4 }')"
if [[ -z "$FREE_MB" || "$FREE_MB" -lt "$MIN_FREE_MB" ]]; then
  echo "ERROR: only ${FREE_MB}MB free on /; a database dump needs about 450MB plus headroom"
  echo "       refusing to migrate without a recoverable database"
  exit 1
fi

DUMP="$BACKUP_DIR/db-migration-$(date +%Y%m%d_%H%M%S).dump"
docker exec "$POSTGRES_CONTAINER" pg_dump -U "$OWNER_USER" -d "$DATABASE_NAME" -Fc -f /tmp/db-migration.dump
docker cp "$POSTGRES_CONTAINER:/tmp/db-migration.dump" "$DUMP"
docker exec "$POSTGRES_CONTAINER" rm -f /tmp/db-migration.dump
test -s "$DUMP"
sha256sum "$DUMP" | tee "$DUMP.sha256"

ls -dt "$BACKUP_DIR"/db-migration-*.dump 2>/dev/null | tail -n "+$((KEEP + 1))" | while IFS= read -r old; do
  echo ">>> removing the older migration dump: $old"
  rm -f "$old" "$old.sha256"
done

echo ">>> database dump written: $DUMP"
