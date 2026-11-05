-- Channel.pollTier: 拉取档位 fast | normal | slow
--
-- 背景:采集侧此前只有一个全局拉取间隔,所有频道共用一个定时器、一个 4 路并行池、
-- 一轮跑完全部 task 的批处理。频道越多,一轮越久,最急的频道(7×24 快讯)只能等
-- 整轮结束 —— 这是随频道数线性恶化的,不是能靠调参数解决的问题。
--
-- 分档之后:高频档独立跑自己的定时器,低频档(研报/中长线)放到 60s+ 也不影响快讯时效。
--
-- 默认值 normal —— 绝大多数频道的常规档。
-- 已有频道按分类做一次初始归位:
--   news     → fast (7×24 快讯,需要即时性)
--   research → slow (研报,不依赖时效)
-- 其余保持 normal。
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "pollTier" TEXT NOT NULL DEFAULT 'normal';

UPDATE "Channel"
SET "pollTier" = 'fast'
WHERE "category" = 'news' AND ("pollTier" IS NULL OR "pollTier" = '');

UPDATE "Channel"
SET "pollTier" = 'slow'
WHERE "category" = 'research' AND ("pollTier" IS NULL OR "pollTier" = '');

-- 兜底:不允许出现非法值,worker 只认 fast/normal/slow
UPDATE "Channel"
SET "pollTier" = 'normal'
WHERE "pollTier" IS NULL OR "pollTier" NOT IN ('fast', 'normal', 'slow');
