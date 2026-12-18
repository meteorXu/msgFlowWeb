-- Final-eligibility provenance and bounded replay boundary (#53).
--
-- PaperSignal carries which layer confirmed the fill so a manual override or
-- a digest-confirmed signal is auditable without re-running the decision.
-- PaperRebuildJob.affectedFrom lets a human override or a digest change replay
-- only the suffix from the earliest affected signal instead of the full
-- 90-day window; NULL keeps the historical "full rebuild" meaning.
ALTER TABLE "PaperSignal"
  ADD COLUMN IF NOT EXISTS "eligibilitySource" TEXT,
  ADD COLUMN IF NOT EXISTS "eligibilityReason" TEXT;

ALTER TABLE "PaperRebuildJob"
  ADD COLUMN IF NOT EXISTS "affectedFrom" TIMESTAMP(3);
