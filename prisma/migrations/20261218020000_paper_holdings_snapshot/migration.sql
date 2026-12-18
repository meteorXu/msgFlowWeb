-- Declared holding snapshots and divergence reports (#55).
--
-- A KOL's 持仓总结 is evidence, not a trade. The desk records the statement
-- and the divergence report it produced, and only auto-closes a position the
-- statement explicitly names as closed and the desk can corroborate.
CREATE TABLE IF NOT EXISTS "PaperHoldingsSnapshot" (
  "id" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "sourceTable" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "messageId" TEXT,
  "originalMessageId" TEXT,
  "signalContextVersion" INTEGER NOT NULL,
  "sessionDate" TEXT NOT NULL,
  "holdingsJson" TEXT NOT NULL,
  "closedJson" TEXT NOT NULL,
  "unresolvedJson" TEXT NOT NULL,
  "policy" TEXT NOT NULL,
  "reportJson" TEXT NOT NULL,
  "appliedClosesJson" TEXT NOT NULL,
  "signalAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaperHoldingsSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperHoldingsSnapshot_source_key"
  ON "PaperHoldingsSnapshot" ("channelId", "sourceTable", "sourceId", "signalContextVersion");

CREATE INDEX IF NOT EXISTS "PaperHoldingsSnapshot_channelId_sessionDate_idx"
  ON "PaperHoldingsSnapshot" ("channelId", "sessionDate");
