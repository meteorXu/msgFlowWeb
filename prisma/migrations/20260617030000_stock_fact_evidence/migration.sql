CREATE TABLE "StockFact" (
    "id" TEXT NOT NULL,
    "stockName" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'watching',
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "tags" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "latestSeenAt" TIMESTAMP(3) NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StockFact_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StockFactEvidence" (
    "id" TEXT NOT NULL,
    "stockFactId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "messageId" TEXT,
    "originalMessageId" TEXT,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "channelIcon" TEXT,
    "messageCreatedAt" TIMESTAMP(3) NOT NULL,
    "snippet" TEXT NOT NULL,
    "linksJson" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StockFactEvidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StockFact_sourceHash_key" ON "StockFact"("sourceHash");
CREATE INDEX "StockFact_stockName_latestSeenAt_idx" ON "StockFact"("stockName", "latestSeenAt" DESC);
CREATE INDEX "StockFact_stockName_status_latestSeenAt_idx" ON "StockFact"("stockName", "status", "latestSeenAt" DESC);
CREATE INDEX "StockFact_category_status_latestSeenAt_idx" ON "StockFact"("category", "status", "latestSeenAt" DESC);

CREATE UNIQUE INDEX "StockFactEvidence_stockFactId_sourceKey_key" ON "StockFactEvidence"("stockFactId", "sourceKey");
CREATE INDEX "StockFactEvidence_stockFactId_idx" ON "StockFactEvidence"("stockFactId");
CREATE INDEX "StockFactEvidence_stockFactId_messageCreatedAt_idx" ON "StockFactEvidence"("stockFactId", "messageCreatedAt" DESC);
CREATE INDEX "StockFactEvidence_channelId_messageCreatedAt_idx" ON "StockFactEvidence"("channelId", "messageCreatedAt" DESC);
CREATE INDEX "StockFactEvidence_messageId_idx" ON "StockFactEvidence"("messageId");

ALTER TABLE "StockFactEvidence" ADD CONSTRAINT "StockFactEvidence_stockFactId_fkey" FOREIGN KEY ("stockFactId") REFERENCES "StockFact"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StockFactEvidence" ADD CONSTRAINT "StockFactEvidence_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE SET NULL ON UPDATE CASCADE;
