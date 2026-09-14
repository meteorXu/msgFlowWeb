-- Add investmentStyle column to Channel table
-- Run this on production database

ALTER TABLE "Channel" ADD COLUMN IF NOT EXISTS "investmentStyle" TEXT;

-- Update Prisma schema to match:
-- investmentStyle String? // AI提炼的投资风格标签
