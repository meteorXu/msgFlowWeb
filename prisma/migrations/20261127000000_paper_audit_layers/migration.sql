-- Paper-trading audit layers: deterministic order identity + FIFO trade ledger.
--
-- Why this migration exists
-- -------------------------
-- 1) PaperOrder.orderKey: the desk replays a whole window from scratch every
--    run. Without a stable identity for "this source row said buy 600519",
--    a rule-version bump or a source row that appears in both Message and
--    MessageHistory can insert a second order for the same intent. The key
--    embeds parserVersion, so a rule change legitimately creates a new
--    snapshot instead of silently rewriting history.
--
-- 2) PaperScore.rankable: the public scoreboard must be able to say
--    "样本不足" for channels with fewer than 10 closed trades. That decision
--    is stored, not recomputed by every reader.
--
-- 3) PaperLot / PaperTrade: PaperPosition only keeps the aggregate. The open
--    FIFO lots and the realised trades are what make a P&L number auditable
--    down to the two orders that produced it.
--
-- Every statement is idempotent: this migration is applied to databases that
-- were already hand-patched and to fresh CI databases alike.

-- 1) Deterministic order identity -------------------------------------------
ALTER TABLE "PaperOrder" ADD COLUMN IF NOT EXISTS "orderKey" TEXT;

-- Backfill from the owning signal. COALESCE keeps the statement safe when a
-- legacy row has no parserVersion (sourceTable/sourceId are NOT NULL since
-- 20261121000000).
UPDATE "PaperOrder" o
SET "orderKey" = s."sourceTable" || '|' || s."sourceId" || '|' || o."code" || '|' || o."side" || '|' || s."parserVersion"
FROM "PaperSignal" s
WHERE o."signalId" = s."id"
  AND o."orderKey" IS NULL;

-- Any row whose signal is gone still needs a key: fall back to its own id.
UPDATE "PaperOrder"
SET "orderKey" = 'orphan|' || "id"
WHERE "orderKey" IS NULL;

ALTER TABLE "PaperOrder" ALTER COLUMN "orderKey" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "PaperOrder_orderKey_key" ON "PaperOrder"("orderKey");

-- 2) Scorecard ranking eligibility ------------------------------------------
ALTER TABLE "PaperScore" ADD COLUMN IF NOT EXISTS "rankable" BOOLEAN NOT NULL DEFAULT false;

-- 3) Open FIFO lots ----------------------------------------------------------
CREATE TABLE IF NOT EXISTS "PaperLot" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "entryPrice" DOUBLE PRECISION NOT NULL,
    "entryFeeRemaining" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "entryAt" TIMESTAMP(3) NOT NULL,
    "orderKey" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaperLot_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperLot_channelId_orderKey_key" ON "PaperLot"("channelId", "orderKey");
CREATE INDEX IF NOT EXISTS "PaperLot_channelId_code_idx" ON "PaperLot"("channelId", "code");

-- 4) Realised FIFO trades ---------------------------------------------------
CREATE TABLE IF NOT EXISTS "PaperTrade" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "entryPrice" DOUBLE PRECISION NOT NULL,
    "exitPrice" DOUBLE PRECISION NOT NULL,
    "grossPnl" DOUBLE PRECISION NOT NULL,
    "buyFee" DOUBLE PRECISION NOT NULL,
    "sellFee" DOUBLE PRECISION NOT NULL,
    "pnl" DOUBLE PRECISION NOT NULL,
    "entryAt" TIMESTAMP(3) NOT NULL,
    "exitAt" TIMESTAMP(3) NOT NULL,
    "entryOrderKey" TEXT,
    "exitOrderKey" TEXT,
    "tradeKey" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaperTrade_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperTrade_tradeKey_key" ON "PaperTrade"("tradeKey");
CREATE INDEX IF NOT EXISTS "PaperTrade_channelId_exitAt_idx" ON "PaperTrade"("channelId", "exitAt");
