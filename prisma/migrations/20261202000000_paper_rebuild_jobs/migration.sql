-- Durable, per-channel work queue for rebuilding derived signal and paper data.
--
-- A route request must survive a process restart. The route therefore writes
-- this row in the same transaction as the channel/override mutation; the cron
-- worker can resume it later from the persisted lease fields.

CREATE TABLE IF NOT EXISTS "PaperRebuildJob" (
  "id" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "signalContextVersion" INTEGER NOT NULL,
  "needsClassification" BOOLEAN NOT NULL DEFAULT false,
  "requestVersion" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "claimToken" TEXT,
  "lastError" TEXT,
  "lastReason" TEXT,
  "completedVersion" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "PaperRebuildJob_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PaperRebuildJob_channelId_key"
  ON "PaperRebuildJob"("channelId");
CREATE INDEX IF NOT EXISTS "PaperRebuildJob_status_availableAt_idx"
  ON "PaperRebuildJob"("status", "availableAt");
CREATE INDEX IF NOT EXISTS "PaperRebuildJob_channelId_status_idx"
  ON "PaperRebuildJob"("channelId", "status");
