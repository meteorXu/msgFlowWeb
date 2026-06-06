-- Indexes for high-traffic API read paths and admin aggregate screens.
-- All statements are idempotent so repeated deploys do not fail if a prior
-- deploy partially applied the migration.

CREATE INDEX IF NOT EXISTS "User_createdAt_idx"
ON "User" ("createdAt" DESC);

CREATE INDEX IF NOT EXISTS "User_invitedBy_idx"
ON "User" ("invitedBy");

CREATE INDEX IF NOT EXISTS "User_invitedBy_inviteRewardClaimed_inviteRewardClaimedAt_idx"
ON "User" ("invitedBy", "inviteRewardClaimed", "inviteRewardClaimedAt" DESC);

CREATE INDEX IF NOT EXISTS "Subscription_channelId_idx"
ON "Subscription" ("channelId");

CREATE INDEX IF NOT EXISTS "Subscription_userId_expiresAt_idx"
ON "Subscription" ("userId", "expiresAt");

CREATE INDEX IF NOT EXISTS "MessageImage_messageId_createdAt_idx"
ON "MessageImage" ("messageId", "createdAt" ASC);

CREATE INDEX IF NOT EXISTS "LLMUsage_callTime_idx"
ON "LLMUsage" ("callTime" DESC);

CREATE INDEX IF NOT EXISTS "SyncLog_channelId_finishedAt_idx"
ON "SyncLog" ("channelId", "finishedAt" DESC);

CREATE INDEX IF NOT EXISTS "SyncLog_channelId_status_startedAt_idx"
ON "SyncLog" ("channelId", "status", "startedAt" DESC);

CREATE INDEX IF NOT EXISTS "SyncLog_status_startedAt_idx"
ON "SyncLog" ("status", "startedAt" DESC);

CREATE INDEX IF NOT EXISTS "PageEvent_createdAt_idx"
ON "PageEvent" ("createdAt" DESC);

CREATE INDEX IF NOT EXISTS "PageEvent_eventType_path_createdAt_idx"
ON "PageEvent" ("eventType", "path", "createdAt" DESC);
