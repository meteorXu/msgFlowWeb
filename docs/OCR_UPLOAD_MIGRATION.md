# OCR Upload Migration Guide

## Background

The admin OCR upload feature (`/admin/ocr`) allows administrators to manually upload images to retry failed OCR attempts. This requires the Next.js container to communicate with the Python OCR engine (`msgflowtrading`).

## Architecture Change

**Before:**
- Direct file system path: `../msgflowtrading/tmp_state/`
- ❌ Failed in Docker: container cannot access host paths

**After:**
- Shared volume: `/opt/msgflow/shared_tmp`
- Docker volumes mount both `msgflowtrading` (read-only) and `shared_tmp` (read-write)

## Production Migration Steps

### 1. Create shared directory on server

```bash
ssh root@43.133.197.160
mkdir -p /opt/msgflow/shared_tmp
chmod 777 /opt/msgflow/shared_tmp
```

### 2. Update docker-compose.yml

The updated `deploy/debian/docker-compose.yml` now includes:

```yaml
volumes:
  - /opt/msgflow/msgflowtrading:/opt/msgflow/msgflowtrading:ro
  - /opt/msgflow/shared_tmp:/opt/msgflow/shared_tmp
```

### 3. Add environment variables

Add to `/opt/msgflow/msgflowweb.env`:

```bash
SHARED_TMP_DIR=/opt/msgflow/shared_tmp
MSGFLOWTRADING_DIR=/opt/msgflow/msgflowtrading
```

### 4. Rebuild and restart

```bash
cd /opt/msgflow/msgFlowWeb
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env down
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env build app
docker compose -f deploy/debian/docker-compose.yml --env-file /opt/msgflow/msgflowweb.env up -d
```

### 5. Verify

Test the OCR upload feature:

1. Go to https://www.msgflow.vip/admin/ocr
2. Find a failed OCR record
3. Click "上传替代图片"
4. Upload an image
5. Check logs: `docker logs msgflow-web --tail=50`

## Cleanup

The shared_tmp directory will accumulate temporary files. Add a cleanup cron:

```bash
# Add to /etc/cron.d/msgflow
0 4 * * * root find /opt/msgflow/shared_tmp -type f -mtime +1 -delete
```

## Rollback

If issues occur, the old code path can be temporarily restored, but it will only work in non-Docker environments.
