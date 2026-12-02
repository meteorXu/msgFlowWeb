-- Scope the append-only signal ledger by the channel context that produced it.
-- A channel rename or KOL nickname change bumps Channel.signalContextVersion,
-- so old decisions remain auditable but cannot feed the paper-trading ledger.

ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "signalContextVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "SignalClassificationRun"
  ADD COLUMN IF NOT EXISTS "channelId" TEXT,
  ADD COLUMN IF NOT EXISTS "signalContextVersion" INTEGER;

-- A manual override must remain addressable after archival. Keeping the old
-- Message FK would make archived rows impossible to override.
ALTER TABLE "SignalOverride"
  DROP CONSTRAINT IF EXISTS "SignalOverride_messageId_fkey";

ALTER TABLE "PaperSignal"
  ADD COLUMN IF NOT EXISTS "signalContextVersion" INTEGER;

ALTER TABLE "PaperRejectedSignal"
  ADD COLUMN IF NOT EXISTS "signalContextVersion" INTEGER;

UPDATE "PaperSignal"
SET "signalContextVersion" = 1
WHERE "signalContextVersion" IS NULL;

UPDATE "PaperRejectedSignal"
SET "signalContextVersion" = 1
WHERE "signalContextVersion" IS NULL;

ALTER TABLE "PaperSignal"
  ALTER COLUMN "signalContextVersion" SET NOT NULL;

ALTER TABLE "PaperRejectedSignal"
  ALTER COLUMN "signalContextVersion" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "SignalClassificationRun_channelId_status_idx"
  ON "SignalClassificationRun"("channelId", "status");

ALTER TABLE "SignalClassification"
  ADD COLUMN IF NOT EXISTS "signalContextVersion" INTEGER;

-- Existing rows were produced under the initial channel context.
UPDATE "SignalClassification"
SET "signalContextVersion" = 1
WHERE "signalContextVersion" IS NULL;

ALTER TABLE "SignalClassification"
  ALTER COLUMN "signalContextVersion" SET NOT NULL;

-- Replace the old three-column uniqueness rule. PostgreSQL may own the
-- index through a constraint (HAVING pg_constraint) or as a standalone
-- index; dropping the wrong object fails with SQLSTATE 2BP01.
DO $$
DECLARE
  has_constraint BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = '"SignalClassification"'::regclass
      AND conname = 'SignalClassification_sourceTable_sourceId_ruleVersion_key'
  ) INTO has_constraint;

  IF has_constraint THEN
    ALTER TABLE "SignalClassification"
      DROP CONSTRAINT "SignalClassification_sourceTable_sourceId_ruleVersion_key";
  ELSE
    DROP INDEX IF EXISTS "SignalClassification_sourceTable_sourceId_ruleVersion_key";
  END IF;
END $$;

DROP INDEX IF EXISTS "SignalClassification_ruleVersion_outcome_idx";

-- A source id is only unique inside its channel. Message and MessageHistory
-- ids are global today, but the ledger must not rely on that incidental
-- property: imports, channel replacement and future stores can preserve a
-- source id under a different channel.
CREATE UNIQUE INDEX IF NOT EXISTS "SignalClassification_channel_source_rule_context_key"
  ON "SignalClassification"("channelId", "sourceTable", "sourceId", "ruleVersion", "signalContextVersion");

CREATE INDEX IF NOT EXISTS "SignalClassification_rule_context_outcome_idx"
  ON "SignalClassification"("ruleVersion", "signalContextVersion", "outcome");

-- The old paper-signal index may be owned by a unique constraint. Resolve the
-- owning object before replacing it so PostgreSQL never returns SQLSTATE 2BP01.
DO $$
DECLARE
  has_constraint BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = '"PaperSignal"'::regclass
      AND conname = 'PaperSignal_sourceTable_sourceId_parserVersion_key'
  ) INTO has_constraint;

  IF has_constraint THEN
    ALTER TABLE "PaperSignal"
      DROP CONSTRAINT "PaperSignal_sourceTable_sourceId_parserVersion_key";
  ELSE
    DROP INDEX IF EXISTS "PaperSignal_sourceTable_sourceId_parserVersion_key";
  END IF;
END $$;

-- Paper-signal identity is channel-scoped for the same reason as the
-- classification ledger. The paper desk must never merge two channels that
-- happen to expose the same upstream source id.
CREATE UNIQUE INDEX IF NOT EXISTS "PaperSignal_channel_source_parser_context_key"
  ON "PaperSignal"("channelId", "sourceTable", "sourceId", "parserVersion", "signalContextVersion");

-- Old identities may exist on databases that applied an earlier draft of this
-- migration. Drop them only after the replacement index exists.
DROP INDEX IF EXISTS "SignalClassification_source_rule_context_key";
DROP INDEX IF EXISTS "PaperSignal_source_parser_context_key";
