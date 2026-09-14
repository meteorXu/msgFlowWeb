-- Add investmentStyle field to Channel table
ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;

-- Example values:
-- "短线游资", "中长线价值", "题材追踪", "宏观策略", "量化交易", "板块轮动"
