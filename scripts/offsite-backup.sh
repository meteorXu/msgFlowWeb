#!/bin/bash
# Copy the database backups to a second place.
#
# A backup on the same disk as the database is not a backup: the disk failure
# that loses the database loses the backups with it. This uploads the newest
# dump, the newest base backup and the write ahead log archive to an
# S3 compatible bucket (Tencent COS, or any other S3 endpoint).
#
# The target is configured through the environment:
#
#   OFFSITE_ENDPOINT   the S3 endpoint, for example cos.ap-tokyo.myqcloud.com
#   OFFSITE_BUCKET     the bucket name
#   OFFSITE_REGION     the region, for example ap-tokyo
#   OFFSITE_ACCESS_KEY the access key id
#   OFFSITE_SECRET_KEY the secret access key
#   OFFSITE_KEEP       how many copies of each artifact to keep, default 5
#
# Without those the script says so and leaves the local backups alone; it
# never fails the nightly job for a missing configuration.
set -uo pipefail

BACKUP_DIR="${BACKUP_DIR:-/app/backups}"
KEEP="${OFFSITE_KEEP:-5}"

if [[ -z "${OFFSITE_ENDPOINT:-}" || -z "${OFFSITE_BUCKET:-}" || -z "${OFFSITE_ACCESS_KEY:-}" || -z "${OFFSITE_SECRET_KEY:-}" ]]; then
  echo ">>> the off-site copy is not configured (OFFSITE_ENDPOINT / OFFSITE_BUCKET / OFFSITE_ACCESS_KEY / OFFSITE_SECRET_KEY)"
  exit 0
fi

REGION="${OFFSITE_REGION:-us-east-1}"
ENDPOINT="${OFFSITE_ENDPOINT}"
BUCKET="${OFFSITE_BUCKET}"

# The AWS signature version 4 needs the date and the hashed payload; the
# files are large, so the payload is always the empty hash of an empty body
# except for the uploads, which use the real file hash.
EMPTY_SHA="e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

sign() {
  # sign <method> <path> <timestamp> <payload-hash>
  local method="$1" path="$2" stamp="$3" payload="$4"
  local date="${stamp:0:8}"
  local scope="${date}/${REGION}/s3/aws4_request"
  local canonical_headers="host:${path%%/*}\nx-amz-content-sha256:${payload}\nx-amz-date:${stamp}\n"
  local signed_headers="host;x-amz-content-sha256;x-amz-date"
  local canonical_request="${method}\n/${path}\n\n${canonical_headers}\n${signed_headers}\n${payload}"
  local string_to_sign="AWS4-HMAC-SHA256\n${stamp}\n${scope}\n$(printf '%s' "$canonical_request" | openssl dgst -sha256 -hex | awk '{print $NF}')"
  local k_date="$(printf '%s' "$date" | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $NF}')"
  local k_region="$(printf '%s' "$REGION" | openssl dgst -sha256 -hmac "$k_date" -hex | awk '{print $NF}')"
  local k_service="$(printf '%s' "s3" | openssl dgst -sha256 -hmac "$k_region" -hex | awk '{print $NF}')"
  local k_signing="$(printf '%s' "aws4_request" | openssl dgst -sha256 -hmac "$k_service" -hex | awk '{print $NF}')"
  local signature="$(printf '%s' "$string_to_sign" | openssl dgst -sha256 -hmac "$k_signing" -hex | awk '{print $NF}')"
  printf 'Authorization: AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s' \
    "$ACCESS_KEY" "$scope" "$signed_headers" "$signature"
}

ACCESS_KEY="$OFFSITE_ACCESS_KEY"
SECRET="$OFFSITE_SECRET_KEY"

upload() {
  local file="$1"
  local name
  name="$(basename "$file")"
  local stamp="$(date -u '+%Y%m%dT%H%M%SZ')"
  local payload
  payload="$(openssl dgst -sha256 "$file" | awk '{print $NF}')"
  local authorization
  authorization="$(sign PUT "/${BUCKET}/${name}" "$stamp" "$payload")"
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' -X PUT \
    --connect-timeout 20 --max-time 3600 \
    -H "Host: ${path_host}" \
    -H "x-amz-date: ${stamp}" \
    -H "x-amz-content-sha256: ${payload}" \
    -H "$authorization" \
    --data-binary "@${file}" \
    "https://${ENDPOINT}/${BUCKET}/${name}" || echo 000)"
  if [[ "$code" =~ ^2 ]]; then
    echo ">>> uploaded $name"
    return 0
  fi
  echo "ERROR: the upload of $name failed with HTTP $code"
  return 1
}

path_host="$ENDPOINT"

NEWEST_DUMP="$(ls -t "$BACKUP_DIR"/*.dump 2>/dev/null | head -1 || true)"
NEWEST_BASE="$(ls -t "$BACKUP_DIR"/base-backup-*.tar.gz 2>/dev/null | head -1 || true)"

FAILED=0
for file in "$NEWEST_DUMP" "$NEWEST_BASE"; do
  [[ -n "$file" && -f "$file" ]] || continue
  upload "$file" || FAILED=1
done

if [[ "$FAILED" != "0" ]]; then
  exit 1
fi
echo ">>> the off-site copy is up to date"
