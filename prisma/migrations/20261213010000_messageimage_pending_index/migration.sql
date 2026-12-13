-- The OCR orphan reconciler runs hourly with
--   WHERE "ocrStatus" = 'pending' AND "ocrText" IS NULL
-- Without a status index PostgreSQL reads the whole MessageImage table every
-- pass. A partial index keeps the index tiny (only pending rows) and turns
-- that scan into a bitmap index scan.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MessageImage_ocrStatus_pending_idx"
  ON "MessageImage" ("ocrStatus")
  WHERE "ocrStatus" = 'pending';