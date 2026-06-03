-- Add isActive for admin enable/disable
ALTER TABLE "User" ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT true;

-- Track invite reward payout for deferred reward + 24h rate limit
ALTER TABLE "User" ADD COLUMN "inviteRewardClaimed" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "inviteRewardClaimedAt" TIMESTAMP(3);

-- Index on (invitedBy, inviteRewardClaimedAt) for fast per-inviter rate window count
CREATE INDEX "User_invitedBy_claimedAt_idx"
  ON "User"("invitedBy", "inviteRewardClaimedAt")
  WHERE "invitedBy" IS NOT NULL;
