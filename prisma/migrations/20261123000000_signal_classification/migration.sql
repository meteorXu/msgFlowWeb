-- Append-only full-corpus signal classification ledger.
CREATE TABLE IF NOT EXISTS "SignalClassification" (
    "id" TEXT NOT NULL,
    "sourceTable" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "messageId" TEXT,
    "originalMessageId" TEXT,
    "feishuMsgId" TEXT,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT,
    "messageAt" TIMESTAMP(3) NOT NULL,
    "outcome" TEXT NOT NULL,
    "action" TEXT,
    "confidence" DOUBLE PRECISION,
    "matchedJson" TEXT,
    "evidenceJson" TEXT,
    "contextJson" TEXT,
    "exclusionCode" TEXT,
    "ruleVersion" TEXT NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SignalClassification_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SignalClassification_outcome_check"
      CHECK ("outcome" IN ('classified', 'unresolved', 'excluded'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "SignalClassification_sourceTable_sourceId_ruleVersion_key"
  ON "SignalClassification"("sourceTable", "sourceId", "ruleVersion");
CREATE INDEX IF NOT EXISTS "SignalClassification_ruleVersion_outcome_idx"
  ON "SignalClassification"("ruleVersion", "outcome");
CREATE INDEX IF NOT EXISTS "SignalClassification_channelId_messageAt_idx"
  ON "SignalClassification"("channelId", "messageAt" DESC);
CREATE INDEX IF NOT EXISTS "SignalClassification_action_messageAt_idx"
  ON "SignalClassification"("action", "messageAt" DESC);

-- Resume checkpoints. Each cursor advances only after its source batch commits.
CREATE TABLE IF NOT EXISTS "SignalClassificationRun" (
    "id" TEXT NOT NULL,
    "runKey" TEXT NOT NULL,
    "ruleVersion" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "snapshotAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "messageMaxId" TEXT,
    "historyMaxId" TEXT,
    "messageCursor" TEXT,
    "historyCursor" TEXT,
    "messageDone" INTEGER NOT NULL DEFAULT 0,
    "historyDone" INTEGER NOT NULL DEFAULT 0,
    "messageSkipped" INTEGER NOT NULL DEFAULT 0,
    "historySkipped" INTEGER NOT NULL DEFAULT 0,
    "messageComplete" BOOLEAN NOT NULL DEFAULT false,
    "historyComplete" BOOLEAN NOT NULL DEFAULT false,
    "messageLedgerCount" INTEGER NOT NULL DEFAULT 0,
    "historyLedgerCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),
    CONSTRAINT "SignalClassificationRun_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SignalClassificationRun_status_check"
      CHECK ("status" IN ('running', 'paused', 'completed', 'failed'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "SignalClassificationRun_runKey_key"
  ON "SignalClassificationRun"("runKey");
CREATE INDEX IF NOT EXISTS "SignalClassificationRun_ruleVersion_status_idx"
  ON "SignalClassificationRun"("ruleVersion", "status");

-- Existing draft databases may already contain this table from an earlier
-- local migration attempt. Backfill the snapshot columns idempotently.
ALTER TABLE "SignalClassificationRun"
  ADD COLUMN IF NOT EXISTS "snapshotAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS "messageMaxId" TEXT,
  ADD COLUMN IF NOT EXISTS "historyMaxId" TEXT;
