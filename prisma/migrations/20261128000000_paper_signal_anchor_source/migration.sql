-- Paper-trading execution provenance and explicit rejection audit.
--
-- The only trustworthy execution anchor is the crawl instant recorded by the
-- collector (Message.ingestedAt or its archive copy). Publication time is used
-- to select the classification window, but it must never be relabelled as an
-- execution timestamp: doing so would invent a price observation that the
-- system did not actually have.
--
-- Rows without a crawl anchor, without a supported stock target, or containing
-- only ETFs stay out of the price engine but remain visible here as rejected
-- audit rows. This prevents "no sample" from hiding an ingestion or parsing
-- failure.
--
-- Every statement is idempotent so it applies cleanly to databases that were
-- already hand-patched as well as to fresh CI databases.

ALTER TABLE "PaperSignal"
  ADD COLUMN IF NOT EXISTS "anchorSource" TEXT,
  ADD COLUMN IF NOT EXISTS "anchorAt" TIMESTAMP(3);

ALTER TABLE "PaperOrder"
  ADD COLUMN IF NOT EXISTS "anchorSource" TEXT,
  ADD COLUMN IF NOT EXISTS "anchorAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "PaperRejectedSignal" (
  "id" TEXT NOT NULL,
  "rejectionKey" TEXT NOT NULL,
  "sourceTable" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "messageId" TEXT,
  "originalMessageId" TEXT,
  "channelId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "code" TEXT,
  "name" TEXT,
  "parserVersion" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PaperRejectedSignal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperRejectedSignal_rejectionKey_key"
  ON "PaperRejectedSignal"("rejectionKey");
CREATE INDEX IF NOT EXISTS "PaperRejectedSignal_channelId_reason_createdAt_idx"
  ON "PaperRejectedSignal"("channelId", "reason", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "PaperRejectedSignal_sourceTable_sourceId_idx"
  ON "PaperRejectedSignal"("sourceTable", "sourceId");
