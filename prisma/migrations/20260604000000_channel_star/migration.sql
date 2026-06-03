-- CreateTable
CREATE TABLE "ChannelStar" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelStar_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChannelStar_userId_createdAt_idx" ON "ChannelStar"("userId", "createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ChannelStar_userId_channelId_key" ON "ChannelStar"("userId", "channelId");

-- AddForeignKey
ALTER TABLE "ChannelStar" ADD CONSTRAINT "ChannelStar_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelStar" ADD CONSTRAINT "ChannelStar_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;
