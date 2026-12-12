-- Dirty outbox for incremental ledger updates. Unlike the watermark tables,
-- this can represent an already-classified row whose OCR text changed.
CREATE TABLE IF NOT EXISTS "SignalClassificationTask" (
  "id" TEXT NOT NULL,
  "sourceTable" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "ruleVersion" TEXT NOT NULL,
  "signalContextVersion" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "claimToken" TEXT,
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SignalClassificationTask_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SignalClassificationTask_source_key"
  ON "SignalClassificationTask"(
    "channelId",
    "sourceTable",
    "sourceId",
    "ruleVersion",
    "signalContextVersion"
  );

CREATE INDEX IF NOT EXISTS "SignalClassificationTask_status_available_idx"
  ON "SignalClassificationTask"("status", "availableAt");

CREATE INDEX IF NOT EXISTS "SignalClassificationTask_channel_status_idx"
  ON "SignalClassificationTask"("channelId", "status");
