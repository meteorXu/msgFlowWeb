CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Keep only indexes that back a real read path. JSON snapshot and MessageLink
-- trgm indexes were never scanned over the database lifetime; migration
-- 20261213020000 removes them so manual reruns cannot recreate the write cost.

CREATE INDEX IF NOT EXISTS "Message_content_trgm_idx"
ON "Message" USING gin (content gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageImage_ocrText_trgm_idx"
ON "MessageImage" USING gin ("ocrText" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageHistory_content_trgm_idx"
ON "MessageHistory" USING gin (content gin_trgm_ops);
