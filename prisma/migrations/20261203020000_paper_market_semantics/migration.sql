-- Persist execution provenance so a paper fill can be independently audited.
-- Existing rows stay NULL: they predate strict one-minute execution and must
-- not be retroactively presented as verified fills.
ALTER TABLE "PaperOrder"
  ADD COLUMN IF NOT EXISTS "quoteSource" TEXT,
  ADD COLUMN IF NOT EXISTS "barIntervalMinutes" INTEGER,
  ADD COLUMN IF NOT EXISTS "fillBarAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "marketSemantics" TEXT;
