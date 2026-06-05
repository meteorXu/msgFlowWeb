# msgFlowWeb

msgFlowWeb is the Next.js front end and API layer for the msgFlow system. It stores normalized Feishu messages in Postgres, serves user/admin pages, receives worker ingest payloads, and runs scheduled aggregations such as briefs and word clouds.

## Architecture

- `src/app`: Next.js App Router pages and route handlers.
- `prisma`: Postgres schema and migrations.
- `sync-worker`: legacy local worker. Production should run workers as separate processes and send data to `/api/ingest`.
- `msgflowtrading` sibling project: Feishu pull/OCR/push worker. It should use `INGEST_SECRET` when posting into this app.

The web process should not own long-running sync work in production. Use an external worker, scheduler, or queue for Feishu crawling/OCR, and keep the web app focused on request/response traffic.

## Required Environment

- `DATABASE_URL`: Postgres connection string.
- `NEXTAUTH_URL`: canonical app URL.
- `NEXTAUTH_SECRET`: NextAuth secret, at least 32 characters.
- `ADMIN_AUTH_SECRET`: admin HMAC cookie secret, at least 32 characters. Falls back to `NEXTAUTH_SECRET`.
- `INGEST_SECRET`: bearer token required by `/api/ingest`.
- `SYNC_WORKER_SECRET`: bearer token required by `/api/admin/sync/logs`.
- `CRON_SECRET`: bearer token required by cron endpoints.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`: email delivery.
- `LLM_PROVIDER`, `LLM_ENDPOINT`, `LLM_MODEL`, `MINIMAX_API_KEY`: optional primary LLM settings.
- `LLM_FALLBACK_PROVIDER`, `LLM_FALLBACK_ENDPOINT`, `LLM_FALLBACK_MODEL`, `OPENAI_API_KEY`: optional fallback LLM settings. Verified compatible fallback is `https://anytokens.cc` with model `gpt-5.5`.

Optional local-only worker controls:

- `ENABLE_LOCAL_SYNC_WORKER=1`: allows admin sync API to spawn a local Python worker.
- `SYNC_WORKER_SCRIPT`: path to `sync_worker.py`.
- `SYNC_WORKER_CWD`: worker working directory.

Do not commit webhook URLs, ingest tokens, Feishu credentials, or user notification IDs.

## Commands

```bash
npm install
npx prisma generate
npx prisma migrate deploy
npm run lint
npm run build
npm run start
```

## Deployment

Deploy the web app to Vercel after configuring all required environment variables. Deploy the worker separately and point it at `/api/ingest` with `Authorization: Bearer $INGEST_SECRET`.
