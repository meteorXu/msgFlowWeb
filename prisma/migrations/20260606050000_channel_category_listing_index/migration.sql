CREATE INDEX IF NOT EXISTS "Channel_category_isActive_isListed_weight_idx"
ON "Channel" ("category", "isActive", "isListed", "weight");
