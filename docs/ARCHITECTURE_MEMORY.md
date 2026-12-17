# Architecture Memory

This file records the current module map after the 2026 architecture cleanup.
Keep it updated when moving ownership boundaries or deleting legacy paths.

## Repositories

- `msgFlowWeb`: Next.js product, database schema, user/admin UI, ingest API, cron APIs, research and market dashboards.
- `msgflowtrading`: Feishu collector and worker runtime. It parses messages, downloads/OCRs images, builds structured ingest payloads, and pushes webhook cards.

## msgFlowWeb Boundaries

- `src/app/api/**/route.ts`: HTTP boundary only. Keep authentication, response shape, and cache headers here.
- `src/lib/**`: business logic and shared data access. Route-specific algorithms should move here once reused by cron/admin/user paths.
- `src/app/(main)/**`: user-facing UI.
- `src/app/(admin)/**`: admin UI.
- `prisma/schema.prisma` and `prisma/migrations/**`: database contract.
- `tests/business/**`: fast unit tests for pure business rules and payload contracts.

## Shared Domain Modules

- `src/lib/wordcloud.ts`: single source for word cloud scopes, rolling 24h query window, whitelist/blocklist, OCR-aware message aggregation, cache keys, and recompute/persist logic. Do not duplicate word cloud extraction in route files.
- `src/lib/ingest-payload.ts`: single source for ingest payload parsing and structured-only message validity.
- `src/lib/ingest-service.ts`: single source for Web-side ingest normalization, promo cleanup, message/image/link persistence, and ingest counters. Keep `/api/ingest` as an HTTP/logging/SSE boundary.
- `src/lib/subscription-service.ts`: single source for user/admin channel subscribe/unsubscribe validation, point debit/refund, subscription upserts/deletes, star cleanup, and subscription point-history remarks.
- `src/lib/admin-channel-service.ts`: single source for admin channel listing, create/update normalization, Feishu chat id uniqueness checks, and channel deletion.
- `src/lib/admin-user-service.ts` and `src/lib/admin-user-analytics-service.ts`: single source for admin user detail/update workflows and per-user behavior analytics. Keep admin user route files as authentication and response mapping only.
- `src/lib/dashboard-recent.ts`: single source for the dashboard recent-message query, cache key, limit normalization, and response mapping.
- `src/lib/channel-list-service.ts`: single source for public channel list, channel unread badges, subscribed-channel membership rows, cache keys, and response mapping.
- `src/lib/channel-message-service.ts`: single source for channel access checks, message pagination params, `/content` message responses, and `/channels/feed` responses.
- `src/lib/tracking-service.ts`: single source for page-event body limits, user-agent parsing, event validation, duration clamping, and compact analytics metadata mapping.
- `src/lib/stock-temperature-*`: A-share temperature model, Sina refresh workflow, crawler-push snapshot normalization, types, and cache helpers.
- `src/lib/audio-transcript-service.ts`: single source for audio transcript payload normalization, transcript artifact upsert, and chunk artifact replacement.
- `src/lib/research-*` and `src/lib/stock-facts.ts`: research digest, stock dossier, fact normalization, and dedupe.

## msgflowtrading Boundaries

- `msgflow_worker.py`: orchestration of Feishu fetch, filters, ingest queue, OCR retry, and webhook sends.
- `worker_message_pipeline.py`: pure per-message assembly helpers, ingest link/image/message payload shaping, filter-content prefix rules, empty-message guards, OCR retry skip heuristics, and paragraph time-head detection.
- `worker_chat_config.py`: worker-compatible chat id normalization for task configs.
- `worker_url_seen.py`: persistent URL dedupe file loading, compaction, and stable writes.
- `worker_cursor.py`: persistent Feishu chat cursor parsing, canonical writes, create-time validation, and resume timestamp calculation.
- `worker_ocr_outbox.py`: OCR retry outbox entry keys, ordered merge/dedupe, enqueue, and concurrent-new preservation rules.
- `worker_ocr_backfill.py`: OCR retry backfill display time formatting, ingest image payload coercion, and full message-id diagnostic formatting.
- `ingest_contract.py`: canonical producer-side payload format for `/api/ingest`.
- `ocr_image_pipeline.py`, `ocr_engine.py`, `ocr_cache.py`, `ocr_quality.py`: OCR download/compression, providers, caching, and quality gates.
- `ocr_orphan_reconcile.py`: repairs DB-pending OCR images back into the worker retry outbox.
- `message_parser.py`, `content_filter.py`, `link_fetcher.py`: parsing and text/link cleanup utilities.
- `state_store.py`: local cursor/outbox/state persistence.

## Cleanup Rules

- Do not store UI placeholders such as `[图片]` in `Message.content`; use structured image records and UI fallback text.
- Message IDs in worker diagnostics should be logged in full. Truncate user IDs and long content previews only.
- Do not add one-off probe scripts at repository root. Put reusable diagnostics under `scripts/` with parameters, or keep local-only probes untracked.
- Keep `sync_config.json` as runtime configuration. Avoid committing environment-specific edits unless intentionally changing the checked-in example contract.
- Web changes that affect runtime behavior must be built, committed, pushed when GitHub is reachable, and deployed to `/opt/msgflow/msgFlowWeb`.

## Git And Packaging Rules

- Before packaging build artifacts or deployment archives, run `git fetch` and `git pull --rebase` in the target repository first.
- If pull/rebase reports code conflicts, stop immediately and ask the user whether to skip packaging/deployment or how to resolve the conflict. Do not package, deploy, force push, or overwrite remote/user changes while conflicts are unresolved.
- Production deployment for `msgFlowWeb` is the Debian Docker Compose flow documented in `docs/DEBIAN_DEPLOY.md`, and the only release path is the `Deploy Web` GitHub Actions workflow (push to `master`, or `workflow_dispatch`). The hand-run deployers (`scripts/deploy.py`, root `deploy.py`) are refused stubs since 2026-12-17; do not substitute any other platform unless the user explicitly requests a platform change.
