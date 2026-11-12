-- 管理员对信号分类的人工改判：优先于规则判定。
CREATE TABLE IF NOT EXISTS "SignalOverride" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SignalOverride_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "SignalOverride_messageId_key"
    ON "SignalOverride"("messageId");

CREATE INDEX IF NOT EXISTS "SignalOverride_kind_idx"
    ON "SignalOverride"("kind");

ALTER TABLE "SignalOverride" ADD CONSTRAINT "SignalOverride_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
