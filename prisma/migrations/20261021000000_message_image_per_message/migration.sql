-- Allow one Feishu image key to be referenced by multiple messages.
ALTER TABLE "MessageImage" DROP CONSTRAINT IF EXISTS "MessageImage_imageKey_key";
CREATE UNIQUE INDEX "MessageImage_messageId_imageKey_key" ON "MessageImage"("messageId", "imageKey");
CREATE INDEX "MessageImage_imageKey_idx" ON "MessageImage"("imageKey");
