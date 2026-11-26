-- 1) 抓取侧上报的入库时刻，模拟盘用它取「获取这条消息时的最新价」。
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "ingestedAt" TIMESTAMP(3);

-- 2) 模拟盘：信号不可变快照(规则改版后追加新版本，不覆盖历史)。
CREATE TABLE IF NOT EXISTS "PaperSignal" (
    "id" TEXT NOT NULL,
    "sourceTable" TEXT,
    "sourceId" TEXT,
    "messageId" TEXT,
    "originalMessageId" TEXT,
    "channelId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "matched" TEXT,
    "confidence" DOUBLE PRECISION,
    "parserVersion" TEXT NOT NULL,
    "signalAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaperSignal_pkey" PRIMARY KEY ("id")
);

-- Rewrite an earlier draft of this migration: a signal is owned by a source
-- row (live Message or MessageHistory archive), not by messageId alone. A
-- logical message can appear in both tables, so messageId is no longer unique.
ALTER TABLE "PaperSignal"
  ADD COLUMN IF NOT EXISTS "sourceTable" TEXT,
  ADD COLUMN IF NOT EXISTS "sourceId" TEXT,
  ADD COLUMN IF NOT EXISTS "originalMessageId" TEXT,
  ALTER COLUMN "messageId" DROP NOT NULL;

UPDATE "PaperSignal"
SET "sourceTable" = COALESCE("sourceTable", 'Message'),
    "sourceId" = COALESCE("sourceId", "messageId")
WHERE "messageId" IS NOT NULL;

ALTER TABLE "PaperSignal"
  ALTER COLUMN "sourceTable" SET NOT NULL,
  ALTER COLUMN "sourceId" SET NOT NULL;

ALTER TABLE "PaperSignal" DROP CONSTRAINT IF EXISTS "PaperSignal_messageId_key";
DROP INDEX IF EXISTS "PaperSignal_messageId_key";

CREATE UNIQUE INDEX IF NOT EXISTS "PaperSignal_sourceTable_sourceId_parserVersion_key"
  ON "PaperSignal"("sourceTable", "sourceId", "parserVersion");
CREATE INDEX IF NOT EXISTS "PaperSignal_messageId_idx" ON "PaperSignal"("messageId");
CREATE INDEX IF NOT EXISTS "PaperSignal_channelId_signalAt_idx" ON "PaperSignal"("channelId", "signalAt" DESC);

-- 3) 模拟盘：一条消息切片后的单只标的意图与成交。
CREATE TABLE IF NOT EXISTS "PaperOrder" (
    "id" TEXT NOT NULL,
    "signalId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "side" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "anchorPrice" DOUBLE PRECISION,
    "fetchPrice" DOUBLE PRECISION,
    "nextBarOpen" DOUBLE PRECISION,
    "fillPrice" DOUBLE PRECISION,
    "fee" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "rejectReason" TEXT,
    "fillAt" TIMESTAMP(3),
    "tradingDate" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaperOrder_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "PaperOrder_channelId_tradingDate_idx" ON "PaperOrder"("channelId", "tradingDate");
CREATE INDEX IF NOT EXISTS "PaperOrder_signalId_idx" ON "PaperOrder"("signalId");
CREATE INDEX IF NOT EXISTS "PaperOrder_code_tradingDate_idx" ON "PaperOrder"("code", "tradingDate");

-- 4) 模拟盘：每个频道每个标的的当前持仓。
CREATE TABLE IF NOT EXISTS "PaperPosition" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "qty" INTEGER NOT NULL,
    "avgCost" DOUBLE PRECISION NOT NULL,
    "lastPrice" DOUBLE PRECISION,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaperPosition_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperPosition_channelId_code_key" ON "PaperPosition"("channelId", "code");

-- 5) 模拟盘：每日收盘净值(200 万初始资金)。
CREATE TABLE IF NOT EXISTS "PaperNav" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "cash" DOUBLE PRECISION NOT NULL,
    "marketValue" DOUBLE PRECISION NOT NULL,
    "totalValue" DOUBLE PRECISION NOT NULL,
    "dayPnl" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cumPnl" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "positionCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PaperNav_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperNav_channelId_tradingDate_key" ON "PaperNav"("channelId", "tradingDate");

-- 6) 模拟盘：KOL 记分卡(30 / 90 / 全周期)。
CREATE TABLE IF NOT EXISTS "PaperScore" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "windowDays" INTEGER NOT NULL,
    "trades" INTEGER NOT NULL,
    "wins" INTEGER NOT NULL,
    "winRate" DOUBLE PRECISION,
    "profitFactor" DOUBLE PRECISION,
    "expectancy" DOUBLE PRECISION,
    "maxDrawdown" DOUBLE PRECISION,
    "totalPnl" DOUBLE PRECISION,
    "orphanSells" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PaperScore_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "PaperScore_channelId_windowDays_key" ON "PaperScore"("channelId", "windowDays");
