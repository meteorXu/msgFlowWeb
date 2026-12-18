-- Per-channel holdings reconciliation policy (#55).
--
-- Default dry_run: a declared snapshot produces a divergence report only and
-- never touches the book. auto_close is opt-in for channels whose statements
-- the operator trusts to mirror the desk's account.
ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "holdingsReconcilePolicy" TEXT NOT NULL DEFAULT 'dry_run';
