#!/bin/bash
# Keep the write ahead log archive inside its budget.
#
# The archive grows with every write to the database. The measured rate in
# quiet operation is about 18MB a day, but a full rebuild of the
# classification ledger writes about 2GB a day, so the archive is trimmed by
# size rather than by age.
set -euo pipefail

ARCHIVE_DIR="${ARCHIVE_DIR:-/app/backups/wal}"
MAX_MB="${MAX_MB:-2048}"

[[ -d "$ARCHIVE_DIR" ]] || { echo ">>> no wal archive directory yet"; exit 0; }

CURRENT_MB="$(du -sm "$ARCHIVE_DIR" | awk '{ print $1 }')"
if [[ -z "$CURRENT_MB" || "$CURRENT_MB" -le "$MAX_MB" ]]; then
  echo ">>> the wal archive is ${CURRENT_MB}MB, within the ${MAX_MB}MB budget"
  exit 0
fi

# The oldest segment first; the archive is a continuous sequence, so the
# oldest ones are the ones no recovery needs any more.
while read -r segment; do
  CURRENT_MB="$(du -sm "$ARCHIVE_DIR" | awk '{ print $1 }')"
  if [[ -z "$CURRENT_MB" || "$CURRENT_MB" -le "$MAX_MB" ]]; then
    break
  fi
  rm -f "$ARCHIVE_DIR/$segment"
  echo ">>> removed the archived segment $segment"
done < <(ls -1 "$ARCHIVE_DIR" | sort)

echo ">>> the wal archive is now $(du -sm "$ARCHIVE_DIR" | awk '{ print $1 }')MB"
