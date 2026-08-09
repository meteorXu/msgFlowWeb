CREATE TABLE "OcrFailureEvent" (
    "id" TEXT NOT NULL,
    "eventHash" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "sourceDate" TEXT,
    "channelId" TEXT,
    "channelName" TEXT NOT NULL,
    "feishuMsgId" TEXT,
    "loggedMessageId" TEXT NOT NULL,
    "messageCreatedAt" TIMESTAMP(3),
    "rootImageKey" TEXT NOT NULL,
    "failedImageKey" TEXT NOT NULL,
    "segmentKey" TEXT,
    "stage" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "errorCode" TEXT,
    "fallbackReason" TEXT,
    "accountName" TEXT,
    "imageHash" TEXT,
    "dimensions" TEXT,
    "imageSize" INTEGER,
    "attempts" INTEGER,
    "requestStatus" TEXT NOT NULL DEFAULT 'open',
    "resolvedAt" TIMESTAMP(3),
    "latestRequestAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OcrFailureEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OcrReprocessRequest" (
    "id" TEXT NOT NULL,
    "failureEventId" TEXT,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "feishuMsgId" TEXT,
    "rootImageKey" TEXT NOT NULL,
    "failedImageKey" TEXT NOT NULL,
    "segmentKey" TEXT,
    "messageCreatedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "requestedByAdminId" TEXT,
    "note" TEXT,
    "lastError" TEXT,
    "claimedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OcrReprocessRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OcrFailureEvent_eventHash_key" ON "OcrFailureEvent"("eventHash");
CREATE INDEX "OcrFailureEvent_channelId_messageCreatedAt_idx" ON "OcrFailureEvent"("channelId", "messageCreatedAt" DESC);
CREATE INDEX "OcrFailureEvent_requestStatus_occurredAt_idx" ON "OcrFailureEvent"("requestStatus", "occurredAt" DESC);
CREATE INDEX "OcrFailureEvent_rootImageKey_occurredAt_idx" ON "OcrFailureEvent"("rootImageKey", "occurredAt" DESC);
CREATE INDEX "OcrFailureEvent_failedImageKey_occurredAt_idx" ON "OcrFailureEvent"("failedImageKey", "occurredAt" DESC);

CREATE INDEX "OcrReprocessRequest_status_createdAt_idx" ON "OcrReprocessRequest"("status", "createdAt" ASC);
CREATE INDEX "OcrReprocessRequest_channelId_createdAt_idx" ON "OcrReprocessRequest"("channelId", "createdAt" DESC);
CREATE INDEX "OcrReprocessRequest_rootImageKey_createdAt_idx" ON "OcrReprocessRequest"("rootImageKey", "createdAt" DESC);
CREATE INDEX "OcrReprocessRequest_failureEventId_createdAt_idx" ON "OcrReprocessRequest"("failureEventId", "createdAt" DESC);

ALTER TABLE "OcrReprocessRequest"
ADD CONSTRAINT "OcrReprocessRequest_failureEventId_fkey"
FOREIGN KEY ("failureEventId") REFERENCES "OcrFailureEvent"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
