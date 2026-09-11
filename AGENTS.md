<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Deployment Guardrail

- Production for this project is always the Debian Docker Compose flow in `docs/DEBIAN_DEPLOY.md`; never choose any hosted platform deployment path unless the user explicitly requests it.
- Before any production deployment work, read `README.md`, `docs/DEBIAN_DEPLOY.md`, and `scripts/deploy.py`.
- The canonical production target is the Tencent Cloud Debian host at `/opt/msgflow/msgFlowWeb`, deployed with Docker Compose and nginx.
- If the user says "deploy to production" without naming a platform, default to the Debian Docker Compose flow above and verify it from repo docs before running any deployment command.
