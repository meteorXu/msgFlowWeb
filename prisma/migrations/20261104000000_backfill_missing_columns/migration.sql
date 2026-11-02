-- 补齐历史上通过手工 SQL / 手工 ALTER 加过、但从未进入 Prisma 迁移链的列。
--
-- 背景:schema.prisma 里声明了这 5 个列，但 prisma/migrations/ 下没有任何迁移创建它们
--   (原先只有两个游离的 .sql 文件 —— prisma migrate deploy 只处理目录形式的迁移,
--    游离文件会被忽略)。
--
-- 后果:
--   1. 全新数据库(CI 门禁 job 建的 postgres)上,任何 User / Channel / Subscription
--      查询都会报 "column does not exist" —— 表建出来了但少列。
--   2. 仓库无法复现生产库结构:生产库这些列是手工加的,重建库就会崩。
--
-- 用 IF NOT EXISTS 保证在已经手工改过这些列的生产库上执行也是幂等的、无副作用。
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "webhooks" TEXT;
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "lastReadAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "resetToken" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "resetTokenExpiry" TIMESTAMP(3);
