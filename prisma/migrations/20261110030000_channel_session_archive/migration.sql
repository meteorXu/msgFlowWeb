-- 每个交易区间结束的证据归档：带上交易日期，方便按日期回溯。
CREATE TABLE IF NOT EXISTS "ChannelSessionArchive" (
    "id" TEXT NOT NULL,
    "tradingDate" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelSessionArchive_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ChannelSessionArchive_tradingDate_kind_key"
    ON "ChannelSessionArchive"("tradingDate", "kind");

CREATE INDEX IF NOT EXISTS "ChannelSessionArchive_tradingDate_idx"
    ON "ChannelSessionArchive"("tradingDate");
