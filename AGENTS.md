<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Mandatory TODO intake

The single work ledger is `E:\msgflow\msgflowtrading\PROJECT_TODO.md`.
Before investigation, code changes, tests, deployment, or cleanup, read it and
register or update a numbered item with objective, status, evidence, and
`Next:` or `Blocked by:`. Set the item to `IN_PROGRESS` before acting. Before
finishing, run
`python E:\msgflow\msgflowtrading\scripts\verify_project_todo.py E:\msgflow\msgflowtrading\PROJECT_TODO.md --max-age-days 7`.
Never report `DONE` without reproducible evidence.

Every progress or final reply must report the current item, completed items,
all remaining non-DONE items, and the next action from the ledger.

If the request is ambiguous, ask at most one concise question about the single
fact that materially changes the implementation. If the code, data, and context
are sufficient, record the reasonable interpretation and proceed without
waiting for repeated confirmation.

## Deployment Guardrail

- Production for this project is always the Debian Docker Compose flow in `docs/DEBIAN_DEPLOY.md`; never choose any hosted platform deployment path unless the user explicitly requests it.
- Before any production deployment work, read `README.md`, `docs/DEBIAN_DEPLOY.md`, and `docs/PRODUCTION_USER_DELETION_2026-12-13.md`.
- Manual deployment is disabled. `scripts/deploy.py` and root `deploy.py` always exit 2; `setup-cicd.sh` and the trading webhook's `/deploy/manual` route were retired for the same reason. Release only through `.github/workflows/deploy.yml` (push to `master` or `workflow_dispatch`).
- The canonical production target is the Tencent Cloud Debian host at `/app/msgFlowWeb`, deployed with Docker Compose and nginx.
- If the user says "deploy to production" without naming a platform, default to the Debian Docker Compose flow above and verify it from repo docs before running any deployment command.
## Production Deployment Memory

The canonical server layout is `/app/msgFlowWeb`, `/app/msgflowtrading`, `/app/msgflowweb.env`, `/app/shared_tmp`, and `/app/backups`. Do not reintroduce `/root/msgflowtrading` or `/opt/msgflow/msgflowtrading` as active runtime directories.

Before changing CI/CD, verify the same target path in Git, Docker Compose, systemd, webhook scripts, and running process command lines. The Trading deployment must back up runtime state, stop services and child processes, update the checkout, restore `.env`/`sync_config.json`/`tmp_state`, restart the complete process tree, and verify settings, message ingest, and OCR independently.

Read `docs/AGENT_OPERATING_NOTES.md` before running shell commands, editing files, or calling the GitHub API from this workspace: it lists the PowerShell quoting traps, the `rg -r` trap, the cross-repository Actions token requirement, and the production diagnosis rules that this workspace has already paid for.

On Windows, PowerShell does not support Bash heredocs or Bash redirection. After any command failure, inspect the exact error and current state before retrying. For database repair, back up first, count and sample records second, and use an explicit predicate before cleanup or re-ingest.

Never run an unqualified `DELETE`, `TRUNCATE`, or Prisma `deleteMany({})` against production. Read `docs/PRODUCTION_USER_DELETION_2026-12-13.md` before any core-user or subscription data operation. The application runtime must not use a PostgreSQL superuser.
