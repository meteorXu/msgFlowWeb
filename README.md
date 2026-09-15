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
- `LLM_PROVIDER`, `LLM_ENDPOINT`, `LLM_MODEL`, `LLM_API_KEY`: optional primary LLM settings. Default primary is the anytokens OpenAI-compatible endpoint.
- `LLM_FALLBACK_PROVIDER`, `LLM_FALLBACK_ENDPOINT`, `LLM_FALLBACK_MODEL`, `LLM_FALLBACK_API_KEY`: first fallback, defaulting to asiai.cloud.
- `LLM_THIRD_FALLBACK_PROVIDER`, `LLM_THIRD_FALLBACK_ENDPOINT`, `LLM_THIRD_FALLBACK_MODEL`, `LLM_THIRD_FALLBACK_API_KEY`: optional second fallback.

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

**IMPORTANT**: Production does NOT have Prisma installed. When adding/modifying database fields:

1. **Add field to `prisma/schema.prisma`** with clear comment
2. **Create SQL migration file** in `prisma/migrations/` OR document the raw SQL in this README
3. **Execute SQL directly on production server**:
   ```bash
   ssh root@43.133.197.160
   export POSTGRES_PASSWORD=$(grep '^POSTGRES_PASSWORD=' /opt/msgflow/msgflowweb.env | cut -d= -f2-)
   psql -h localhost -U msgflow -d msgflow -c 'YOUR_SQL_HERE'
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
git add .
git commit -m "Your commit message"
git push origin main
```

The CI/CD pipeline will automatically:
- Build the Docker image
- Deploy to production server
- Run database migrations
- Restart services

**Production environment:**
- Tencent Cloud Debian server (43.133.197.160)
- PostgreSQL runs in the `msgflow-postgres` container
- Next.js app runs in the `msgflow-web` container
- Nginx terminates HTTPS and proxies to `127.0.0.1:3000`
- Linux cron calls scheduled API endpoints with `CRON_SECRET`

For manual deployment or initial server setup, see `docs/DEBIAN_DEPLOY.md`.
