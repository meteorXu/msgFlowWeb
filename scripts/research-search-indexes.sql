CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "Message_content_trgm_idx"
ON "Message" USING gin (content gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageImage_ocrText_trgm_idx"
ON "MessageImage" USING gin ("ocrText" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageLink_extractedText_trgm_idx"
ON "MessageLink" USING gin ("extractedText" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageHistory_content_trgm_idx"
ON "MessageHistory" USING gin (content gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageHistory_linksJson_trgm_idx"
ON "MessageHistory" USING gin ("linksJson" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageHistory_imagesJson_trgm_idx"
ON "MessageHistory" USING gin ("imagesJson" gin_trgm_ops);

CREATE INDEX IF NOT EXISTS "MessageHistory_artifactsJson_trgm_idx"
ON "MessageHistory" USING gin ("artifactsJson" gin_trgm_ops);
