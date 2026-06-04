-- 早盘 brief 信源扩展:MessageLink 表 + Channel.category 字段。
-- 手写 SQL 原因:prisma migrate dev 需联网(db.prisma.io 当前不可达),
-- schema.prisma 已在本地更新,本 SQL 供下次 `prisma migrate deploy` 使用。

-- AlterTable
ALTER TABLE "Channel" ADD COLUMN "category" TEXT;

-- CreateTable
CREATE TABLE "MessageLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "messageId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "urlType" TEXT NOT NULL,
    "extractedText" TEXT,
    "fetchStatus" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE INDEX "MessageLink_messageId_idx" ON "MessageLink"("messageId");
CREATE INDEX "MessageLink_urlType_fetchStatus_idx" ON "MessageLink"("urlType", "fetchStatus");

-- AddForeignKey
ALTER TABLE "MessageLink" ADD CONSTRAINT "MessageLink_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
