-- Investment Style Migration for Docker PostgreSQL
-- 在生产服务器上执行：docker exec msgflow-postgres psql -U postgres -d msgflow -f /path/to/this/file.sql

-- 1. 添加列
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;

-- 2. 设置投资风格标签
UPDATE "Channel" SET "investmentStyle" = '短线' WHERE name LIKE '%复盘哥%' AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '短线' WHERE name LIKE '%博弈大师%' AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '中长线' WHERE name LIKE '%私募机构圈%' AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '中长线' WHERE name LIKE '%价值投资%' AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '盘面分析' WHERE name LIKE '%大成路%' AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '题材' WHERE (name LIKE '%题材%' OR name LIKE '%热点%') AND "isActive" = true;
UPDATE "Channel" SET "investmentStyle" = '技术' WHERE (name LIKE '%技术%' OR name LIKE '%量化%') AND "isActive" = true;

-- 3. 验证结果
SELECT name, "investmentStyle", weight FROM "Channel" WHERE "isActive" = true AND "isListed" = true ORDER BY weight DESC;
