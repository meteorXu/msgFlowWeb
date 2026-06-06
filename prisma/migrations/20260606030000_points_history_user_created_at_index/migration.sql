CREATE INDEX IF NOT EXISTS "PointsHistory_userId_createdAt_idx"
ON "PointsHistory" ("userId", "createdAt" DESC);
