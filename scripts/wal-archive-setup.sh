#!/bin/bash
# Prepare the write ahead log archive directory.
#
# The archive lives on the host so it survives a container rebuild, and the
# postgres user owns it, because the archive command runs as the database
# user inside the container.
set -euo pipefail

ARCHIVE_DIR="${ARCHIVE_DIR:-/app/backups/wal}"
POSTGRES_UID="${POSTGRES_UID:-999}"
POSTGRES_GID="${POSTGRES_GID:-999}"

mkdir -p "$ARCHIVE_DIR"
chown "$POSTGRES_UID:$POSTGRES_GID" "$ARCHIVE_DIR"
chmod 750 "$ARCHIVE_DIR"
echo ">>> the wal archive directory is ready: $ARCHIVE_DIR"
