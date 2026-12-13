-- These indexes were created before query shapes were known and have never
-- been scanned (pg_stat_database.stats_reset is NULL, so counters cover the
-- database lifetime). They only add write amplification.
--
-- Deliberately NOT dropped:
--   * MessageImage_imageKey_idx: the imageKey text-propagation path uses it;
--     pg_stat_user_indexes undercounts that access.
--   * PageEvent_createdAt_idx: admin analytics scans it (319 scans) and its
--     queries filter on createdAt only.
--   * PageEvent_userId_createdAt_idx: per-user analytics reads
--     WHERE "userId" = ... AND "createdAt" >= ...; its zero counter does not
--     prove it is unused.

DROP INDEX CONCURRENTLY IF EXISTS "MessageHistory_imagesJson_trgm_idx";
DROP INDEX CONCURRENTLY IF EXISTS "MessageHistory_linksJson_trgm_idx";
DROP INDEX CONCURRENTLY IF EXISTS "MessageHistory_artifactsJson_trgm_idx";
DROP INDEX CONCURRENTLY IF EXISTS "MessageLink_extractedText_trgm_idx";
DROP INDEX CONCURRENTLY IF EXISTS "PageEvent_eventType_path_createdAt_idx";
DROP INDEX CONCURRENTLY IF EXISTS "PageEvent_path_createdAt_idx";
DROP INDEX CONCURRENTLY IF EXISTS "PageEvent_eventType_createdAt_idx";
DROP INDEX CONCURRENTLY IF EXISTS "OcrFailureEvent_requestStatus_occurredAt_idx";
