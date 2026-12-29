-- CreateTable
CREATE TABLE "PaperSignalCandidate" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT,
    "messageId" TEXT NOT NULL,
    "sourceTable" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "signalContextVersion" INTEGER NOT NULL DEFAULT 1,
    "ruleAction" TEXT NOT NULL,
    "publishedDate" TEXT,
    "signalAt" TIMESTAMP(3),
    "digestVerdict" TEXT NOT NULL,
    "eligibilitySource" TEXT NOT NULL,
    "eligibilityReason" TEXT NOT NULL,
    "executable" BOOLEAN NOT NULL DEFAULT false,
    "dropReason" TEXT,
    "subjectResolved" BOOLEAN NOT NULL DEFAULT false,
    "subjectCode" TEXT,
    "subjectName" TEXT,
    "subjectNote" TEXT,
    "content" TEXT,
    "ruleVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaperSignalCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaperSignalCandidate_channelId_publishedDate_idx" ON "PaperSignalCandidate"("channelId", "publishedDate");

-- CreateIndex
CREATE INDEX "PaperSignalCandidate_dropReason_publishedDate_idx" ON "PaperSignalCandidate"("dropReason", "publishedDate");

-- CreateIndex
CREATE INDEX "PaperSignalCandidate_digestVerdict_publishedDate_idx" ON "PaperSignalCandidate"("digestVerdict", "publishedDate");

-- CreateIndex
CREATE INDEX "PaperSignalCandidate_executable_publishedDate_idx" ON "PaperSignalCandidate"("executable", "publishedDate");

-- CreateIndex
CREATE UNIQUE INDEX "PaperSignalCandidate_channel_message_context_key" ON "PaperSignalCandidate"("channelId", "messageId", "signalContextVersion");
