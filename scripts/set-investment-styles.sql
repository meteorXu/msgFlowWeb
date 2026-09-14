-- 为所有频道设置投资风格标签
-- 执行前请先确认 investmentStyle 列已存在：
-- ALTER TABLE "Channel" ADD COLUMN "investmentStyle" TEXT;

-- 1. 首先查看所有活跃频道
SELECT id, name, description, "investmentStyle"
FROM "Channel"
WHERE "isActive" = true AND "isListed" = true
ORDER BY weight DESC, "createdAt" ASC;

-- 2. 根据频道特点设置投资风格
-- 短线交易类
UPDATE "Channel" SET "investmentStyle" = '短线' WHERE name LIKE '%复盘哥%';
UPDATE "Channel" SET "investmentStyle" = '短线' WHERE name LIKE '%博弈大师%';

-- 中长线投资类
UPDATE "Channel" SET "investmentStyle" = '中长线' WHERE name LIKE '%私募机构圈%';
UPDATE "Channel" SET "investmentStyle" = '中长线' WHERE name LIKE '%价值投资%';

-- 盘面分析类（可能是短中线结合）
UPDATE "Channel" SET "investmentStyle" = '盘面分析' WHERE name LIKE '%大成路%';

-- 题材热点类
UPDATE "Channel" SET "investmentStyle" = '题材' WHERE name LIKE '%题材%' OR name LIKE '%热点%';

-- 技术分析类
UPDATE "Channel" SET "investmentStyle" = '技术' WHERE name LIKE '%技术%' OR name LIKE '%量化%';

-- 3. 验证设置结果
SELECT name, "investmentStyle", weight
FROM "Channel"
WHERE "isActive" = true AND "isListed" = true
ORDER BY weight DESC, "createdAt" ASC;

-- 4. 如果需要手动设置特定频道，使用以下模板：
-- UPDATE "Channel" SET "investmentStyle" = '短线' WHERE id = 'channel-uuid-here';
