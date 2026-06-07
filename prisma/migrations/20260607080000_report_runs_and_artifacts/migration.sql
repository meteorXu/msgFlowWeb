-- Persist derived message content and background report execution logs.

CREATE TABLE "MessageArtifact" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "linkId" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "content" TEXT,
    "rawText" TEXT,
    "model" TEXT,
    "provider" TEXT,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "sourceHash" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageArtifact_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ReportRun" (
    "id" TEXT NOT NULL,
    "reportType" TEXT NOT NULL,
    "reportKey" TEXT,
    "status" TEXT NOT NULL,
    "trigger" TEXT,
    "windowStart" TIMESTAMP(3),
    "windowEnd" TIMESTAMP(3),
    "sourceCount" INTEGER NOT NULL DEFAULT 0,
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cost" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "meta" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ReportRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MessageArtifact_messageId_kind_status_idx" ON "MessageArtifact"("messageId", "kind", "status");
CREATE INDEX "MessageArtifact_linkId_kind_status_idx" ON "MessageArtifact"("linkId", "kind", "status");
CREATE INDEX "MessageArtifact_kind_status_updatedAt_idx" ON "MessageArtifact"("kind", "status", "updatedAt");
CREATE INDEX "ReportRun_reportType_reportKey_idx" ON "ReportRun"("reportType", "reportKey");
CREATE INDEX "ReportRun_reportType_status_startedAt_idx" ON "ReportRun"("reportType", "status", "startedAt" DESC);
CREATE INDEX "ReportRun_startedAt_idx" ON "ReportRun"("startedAt" DESC);

ALTER TABLE "MessageArtifact" ADD CONSTRAINT "MessageArtifact_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MessageArtifact" ADD CONSTRAINT "MessageArtifact_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "MessageLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;
