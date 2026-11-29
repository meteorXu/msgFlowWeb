-- Migration 20261130000000 added unquoted camelCase columns. PostgreSQL folds
-- unquoted identifiers to lowercase, so Prisma could not address them. Rename
-- the existing columns instead of adding replacements, preserving row values.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'SignalClassificationRun'
      AND column_name = 'initialmessagecursor'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'SignalClassificationRun'
      AND column_name = 'initialMessageCursor'
  ) THEN
    ALTER TABLE "SignalClassificationRun"
      RENAME COLUMN initialmessagecursor TO "initialMessageCursor";
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'SignalClassificationRun'
      AND column_name = 'initialhistorycursor'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'SignalClassificationRun'
      AND column_name = 'initialHistoryCursor'
  ) THEN
    ALTER TABLE "SignalClassificationRun"
      RENAME COLUMN initialhistorycursor TO "initialHistoryCursor";
  END IF;
END
$$;

ALTER TABLE "SignalClassificationRun"
  ADD COLUMN IF NOT EXISTS "initialMessageCursor" TEXT,
  ADD COLUMN IF NOT EXISTS "initialHistoryCursor" TEXT;