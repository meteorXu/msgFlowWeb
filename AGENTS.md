<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Deployment Guardrail

- Production for this project is always the Debian Docker Compose flow in `docs/DEBIAN_DEPLOY.md`; never choose any hosted platform deployment path unless the user explicitly requests it.
- Before any production deployment work, read `README.md`, `docs/DEBIAN_DEPLOY.md`, `scripts/deploy.py`, and `docs/PRODUCTION_USER_DELETION_2026-12-13.md`.
- The canonical production target is the Tencent Cloud Debian host at `/app/msgFlowWeb`, deployed with Docker Compose and nginx.
- If the user says "deploy to production" without naming a platform, default to the Debian Docker Compose flow above and verify it from repo docs before running any deployment command.
## Production Deployment Memory

The canonical server layout is `/app/msgFlowWeb`, `/app/msgflowtrading`, `/app/msgflowweb.env`, `/app/shared_tmp`, and `/app/backups`. Do not reintroduce `/root/msgflowtrading` or `/opt/msgflow/msgflowtrading` as active runtime directories.

Before changing CI/CD, verify the same target path in Git, Docker Compose, systemd, webhook scripts, and running process command lines. The Trading deployment must back up runtime state, stop services and child processes, update the checkout, restore `.env`/`sync_config.json`/`tmp_state`, restart the complete process tree, and verify settings, message ingest, and OCR independently.

On Windows, PowerShell does not support Bash heredocs or Bash redirection. After any command failure, inspect the exact error and current state before retrying. For database repair, back up first, count and sample records second, and use an explicit predicate before cleanup or re-ingest.

Never run an unqualified `DELETE`, `TRUNCATE`, or Prisma `deleteMany({})` against production. Read `docs/PRODUCTION_USER_DELETION_2026-12-13.md` before any core-user or subscription data operation. The application runtime must not use a PostgreSQL superuser.
