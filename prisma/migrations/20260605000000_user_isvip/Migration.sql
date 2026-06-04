-- 智库 VIP 通行:User 表加 isVip/vipExpiresAt/vipGrantedAt 三个字段。
-- 启用后,VIP 用户无需逐频道订阅即可访问 /research 内容。
-- 手写 SQL 原因:prisma migrate dev 需联网(db.prisma.io 当前不可达),
-- schema.prisma 已在本地更新,本 SQL 供下次 `prisma migrate deploy` 使用。

-- AlterTable
ALTER TABLE "User" ADD COLUMN "isVip" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "vipExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "vipGrantedAt" TIMESTAMP(3);
