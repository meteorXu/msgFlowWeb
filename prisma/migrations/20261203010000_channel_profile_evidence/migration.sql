-- Keep generated channel descriptions distinguishable from manual edits and
-- retain the exact classifier evidence used to generate them.
ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "descriptionSource" TEXT,
  ADD COLUMN IF NOT EXISTS "descriptionRuleVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "descriptionSignalContextVersion" INTEGER,
  ADD COLUMN IF NOT EXISTS "descriptionGeneratedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "descriptionGenerationError" TEXT;

CREATE TABLE IF NOT EXISTS "ChannelProfileEvidence" (
  "id" TEXT NOT NULL,
  "channelId" TEXT NOT NULL,
  "classificationId" TEXT,
  "sourceTable" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "messageId" TEXT,
  "originalMessageId" TEXT,
  "feishuMsgId" TEXT,
  "messageAt" TIMESTAMP(3) NOT NULL,
  "excerpt" TEXT NOT NULL,
  "matchedJson" TEXT,
  "evidenceJson" TEXT,
  "contextJson" TEXT,
  "ruleVersion" TEXT NOT NULL,
  "signalContextVersion" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ChannelProfileEvidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelProfileEvidence_source_context_key"
  ON "ChannelProfileEvidence"("channelId", "sourceTable", "sourceId", "ruleVersion", "signalContextVersion");
CREATE INDEX IF NOT EXISTS "ChannelProfileEvidence_channel_context_time_idx"
  ON "ChannelProfileEvidence"("channelId", "ruleVersion", "signalContextVersion", "messageAt" DESC);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ChannelProfileEvidence_channelId_fkey'
  ) THEN
    ALTER TABLE "ChannelProfileEvidence"
      ADD CONSTRAINT "ChannelProfileEvidence_channelId_fkey"
      FOREIGN KEY ("channelId") REFERENCES "Channel"("id")
      ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;
