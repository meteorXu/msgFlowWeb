CREATE TABLE "MessageHistory" (
    "id" TEXT NOT NULL,
    "originalMessageId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "channelIcon" TEXT,
    "feishuMsgId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "images" TEXT,
    "messageCreatedAt" TIMESTAMP(3) NOT NULL,
    "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "imageCount" INTEGER NOT NULL DEFAULT 0,
    "linkCount" INTEGER NOT NULL DEFAULT 0,
    "artifactCount" INTEGER NOT NULL DEFAULT 0,
    "imagesJson" TEXT,
    "linksJson" TEXT,
    "artifactsJson" TEXT,
    CONSTRAINT "MessageHistory_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MessageHistory_originalMessageId_key" ON "MessageHistory"("originalMessageId");
CREATE UNIQUE INDEX "MessageHistory_feishuMsgId_key" ON "MessageHistory"("feishuMsgId");
CREATE INDEX "MessageHistory_channelId_messageCreatedAt_id_idx" ON "MessageHistory"("channelId", "messageCreatedAt" DESC, "id");
CREATE INDEX "MessageHistory_messageCreatedAt_idx" ON "MessageHistory"("messageCreatedAt" DESC);
CREATE INDEX "MessageHistory_archivedAt_idx" ON "MessageHistory"("archivedAt" DESC);
