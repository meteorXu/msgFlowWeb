-- Speeds up cross-channel time-window scans such as word cloud and research digests.
CREATE INDEX IF NOT EXISTS "Message_createdAt_idx"
ON "Message" ("createdAt" DESC);
