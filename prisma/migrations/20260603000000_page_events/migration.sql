-- CreateTable
CREATE TABLE "PageEvent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "durationMs" INTEGER,
    "meta" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PageEvent_userId_createdAt_idx" ON "PageEvent"("userId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "PageEvent_path_createdAt_idx" ON "PageEvent"("path", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "PageEvent_eventType_createdAt_idx" ON "PageEvent"("eventType", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "PageEvent" ADD CONSTRAINT "PageEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
