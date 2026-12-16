-- The lookup "does this image key already have an OCR text" answered
-- "which rows have this key and a text" - and one image key is carried by
-- 176438 messages, so the answer read 177788 rows into the application,
-- took minutes and filled the memory until the kernel killed it.
--
-- A partial index over the keys that have a text answers the question with
-- one index entry: the rows that are not "success with a text" are not in it.
CREATE INDEX IF NOT EXISTS "MessageImage_imageKey_success_text_idx"
  ON "MessageImage" ("imageKey")
  WHERE "ocrStatus" = 'success' AND "ocrText" IS NOT NULL;
