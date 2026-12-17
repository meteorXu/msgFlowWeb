-- Whether a channel contributes intraday buy/sell signals.
--
-- This is a *trading* switch, not a classification switch: a channel with
-- signalsEnabled = false still gets plan / review / research labels in the
-- ledger, it just never reaches the paper desk or the /intraday trade list.
ALTER TABLE "Channel"
  ADD COLUMN IF NOT EXISTS "signalsEnabled" BOOLEAN NOT NULL DEFAULT TRUE;

-- Research notes and 7x24 news feeds publish no trades of their own. They keep
-- their ledger rows (the labels are still useful), but they should not spend
-- the paper desk on a 90-day replay. Everything else keeps TRUE, including
-- channels with no trades yet: only an operator can judge those.
UPDATE "Channel"
  SET "signalsEnabled" = FALSE
  WHERE category IN ('research', 'news');

-- The trading read path filters on all four together (see
-- SIGNAL_TRADING_CHANNEL_WHERE); a composite index keeps it a single scan
-- instead of four independent predicates over the channel table.
CREATE INDEX IF NOT EXISTS "Channel_signalsEnabled_isActive_isListed_category_idx"
  ON "Channel" ("signalsEnabled", "isActive", "isListed", category);
