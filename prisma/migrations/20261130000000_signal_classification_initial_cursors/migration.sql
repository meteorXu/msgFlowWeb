-- Persist the immutable starting cursors for incremental classification runs.
-- messageCursor/historyCursor advance with each committed batch; these columns
-- retain the original boundary so a resumed run cannot silently reclassify or
-- skip older rows.
ALTER TABLE "SignalClassificationRun"
  ADD COLUMN IF NOT EXISTS initialMessageCursor TEXT,
  ADD COLUMN IF NOT EXISTS initialHistoryCursor TEXT;
