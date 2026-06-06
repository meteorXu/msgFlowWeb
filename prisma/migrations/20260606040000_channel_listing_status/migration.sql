ALTER TABLE "Channel"
ADD COLUMN IF NOT EXISTS "isListed" BOOLEAN NOT NULL DEFAULT true;

UPDATE "Channel"
SET "isListed" = false
WHERE "name" = '机构研报';

CREATE INDEX IF NOT EXISTS "Channel_isListed_isActive_weight_idx"
ON "Channel" ("isListed", "isActive", "weight");
