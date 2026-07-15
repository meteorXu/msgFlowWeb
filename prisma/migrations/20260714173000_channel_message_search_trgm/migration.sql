CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "Message_content_trgm_idx"
ON "Message"
USING gin ("content" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageImage_ocrText_trgm_idx"
ON "MessageImage"
USING gin ("ocrText" gin_trgm_ops);
