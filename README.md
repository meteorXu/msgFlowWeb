# msgFlowWeb

msgFlowWeb is the Next.js front end and API layer for the msgFlow system. It stores normalized Feishu messages in Postgres, serves user/admin pages, receives worker ingest payloads, and runs scheduled aggregations such as briefs and word clouds.

## Architecture

- `src/app`: Next.js App Router pages and route handlers.
- `prisma`: Postgres schema and migrations.
- `msgflowtrading` sibling project: Feishu pull/OCR/push worker. It should use `INGEST_SECRET` when posting into this app.

The web process should not own long-running sync work in production. Use an external worker, scheduler, or queue for Feishu crawling/OCR, and keep the web app focused on request/response traffic.

For higher concurrency, keep Postgres as the write source of truth and add pressure relief in this order:

- Use Redis TTL caching for high-frequency read APIs.
- Keep Prisma connection limits conservative; add PgBouncer before adding app replicas.
- Batch analytics writes and keep LLM/OCR/report generation in workers or cron-triggered jobs.
- Add read replicas only after cached read traffic still saturates Postgres.

## Required Environment

- `DATABASE_URL`: Postgres connection string.
- `REDIS_URL`: optional Redis cache URL. The Debian Docker Compose stack provides `redis://redis:6379`; if unset, route handlers fall back to short in-process TTL cache.
- `NEXTAUTH_URL`: canonical app URL.
- `NEXTAUTH_SECRET`: NextAuth secret, at least 32 characters.
- `ADMIN_AUTH_SECRET`: admin HMAC cookie secret, at least 32 characters. Falls back to `NEXTAUTH_SECRET`.
- `INGEST_SECRET`: bearer token required by `/api/ingest`.
- `CRON_SECRET`: bearer token required by cron endpoints.
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`: email delivery.
- `LLM_PROVIDER`, `LLM_ENDPOINT`, `LLM_MODEL`, `LLM_API_KEY`: primary LLM settings. `LLM_ENDPOINT` is required.
- `LLM_FIRST_FALLBACK_PROVIDER`, `LLM_FIRST_FALLBACK_ENDPOINT`, `LLM_FIRST_FALLBACK_MODEL`, `LLM_FIRST_FALLBACK_API_KEY`: the only supported backup chain, used by brief, intraday, and recap generation.
- `ANYTOKENS_OCR_API_KEY`, `ANYTOKENS_OCR_ENDPOINT`, `ANYTOKENS_OCR_MODEL`, `ANYTOKENS_OCR_TIMEOUT_SEC`: final OCR fallback after SiliconFlow and MiniMax. `ANYTOKENS_OCR_API_KEY` may fall back to `LLM_FIRST_FALLBACK_API_KEY`. Image calls are guarded by the verified vision-capability registry in `src/lib/llm-vision.ts`; text-only models such as `deepseek-v4-pro`, `glm-5.3`, and `deepseek-flash` are never sent images.

The legacy `CRON_CURRENT_CONVERSATION_LLM_*`, `LLM_FALLBACK_*`, and `LLM_THIRD_FALLBACK_*` settings are no longer read.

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

## Database Schema Changes

**MANDATORY INCIDENT RECORD:** before production database work, read
[`docs/PRODUCTION_USER_DELETION_2026-12-13.md`](docs/PRODUCTION_USER_DELETION_2026-12-13.md).
It records the unconditional `DELETE FROM "User"` incident, cascade loss of
subscriptions, schema drift, recovery evidence, and the required deletion gates.

**IMPORTANT**: Production does NOT have Prisma installed. When adding/modifying database fields:

1. **Add field to `prisma/schema.prisma`** with clear comment
2. **Create SQL migration file** in `prisma/migrations/` OR document the raw SQL in this README
3. **For an approved database change, execute the exact reviewed SQL on the production server**:
   ```bash
   ssh root@43.133.197.160
   docker exec -it msgflow-postgres psql -U msgflow -d msgflow
   -- In psql, start with read-only checks; do not paste an unqualified destructive statement.
   SET default_transaction_read_only = on;
   SELECT current_database(), current_user;
   ```
4. **Verify field exists** before deploying code that references it
5. **Deploy code** that uses the new field

Example - adding `investmentStyle` to Channel:
```sql
ALTER TABLE "Channel" ADD COLUMN "investmentStyle" TEXT;
```

Never deploy code that queries a field before the production database has that column - it will break all APIs using that table.

## Deployment

**Current method: Automated CI/CD**

The project uses automated CI/CD. To deploy to production:

```bash
git add path/to/reviewed-file-1 path/to/reviewed-file-2
git diff --cached --check
git commit -m "Your commit message"
git push origin master
```

The CI/CD pipeline will automatically:
- Build the Docker image
- Deploy to production server
- Run database migrations
- Restart services

Before a release with database changes, record the user count, subscription count,
orphan-subscription count, and actual foreign-key constraints. Any unexpected loss or
new orphan row must halt deployment. See
[`docs/PRODUCTION_USER_DELETION_2026-12-13.md`](docs/PRODUCTION_USER_DELETION_2026-12-13.md).

**Production environment:**
- Tencent Cloud Debian server (43.133.197.160)
- PostgreSQL runs in the `msgflow-postgres` container
- Next.js app runs in the `msgflow-web` container
- Nginx terminates HTTPS and proxies to `127.0.0.1:3000`
- Linux cron calls scheduled API endpoints with `CRON_SECRET`

For initial server setup see `docs/DEBIAN_DEPLOY.md`. Releases are CI-only:
push to `master` (or run the `Deploy Web` workflow via `workflow_dispatch`) and
let GitHub Actions build, ship, migrate and verify. The hand-run deployers were
disabled on 2026-12-17 after one of them started the container with a blank
`DATABASE_URL`; see `PROJECT_TODO.md` item 47. The production paths in the guide
must match `/app/msgFlowWeb` and `/app/msgflowweb.env`; do not execute legacy
`/opt/msgflow/msgFlowWeb` examples against the live host.
