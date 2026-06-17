import { prisma } from "@/lib/db";

// Minimum account age (ms) before invite reward becomes claimable.
const MIN_ACCOUNT_AGE_MS = 5 * 60 * 1000;
// Per-inviter rate cap: max successful invite rewards paid in a 24h window.
const INVITE_DAILY_LIMIT = 5;
const INVITER_REWARD = 10;
const INVITEE_REWARD = 10;

export interface InviteClaimResult {
  claimed: boolean;
  reason?: string;
  inviterRewarded?: number;
  inviteeRewarded?: number;
}

/**
 * Idempotently claim the invite reward for a newly-logged-in user.
 * Called from the NextAuth `signIn` callback on credentials login.
 *
 * Returns the claim result without throwing — failures are logged but do
 * not block the user from logging in.
 */
export async function claimInviteReward(userId: string): Promise<InviteClaimResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      emailVerified: true,
      createdAt: true,
      invitedBy: true,
      inviteRewardClaimed: true,
    },
  });

  if (!user) return { claimed: false, reason: "user-not-found" };
  if (user.inviteRewardClaimed) return { claimed: false, reason: "already-claimed" };
  if (!user.invitedBy) return { claimed: false, reason: "no-inviter" };
  if (!user.emailVerified) return { claimed: false, reason: "email-not-verified" };

  const ageMs = Date.now() - user.createdAt.getTime();
  if (ageMs < MIN_ACCOUNT_AGE_MS) {
    return { claimed: false, reason: "account-too-new" };
  }

  // Rate limit per inviter
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const recentCount = await prisma.user.count({
    where: {
      invitedBy: user.invitedBy,
      inviteRewardClaimed: true,
      inviteRewardClaimedAt: { gte: since },
    },
  });
  if (recentCount >= INVITE_DAILY_LIMIT) {
    return { claimed: false, reason: "inviter-rate-limited" };
  }

  // Atomic claim — guard against double-fire if the user logs in twice in
  // quick succession before the first claim's `claimed=true` is visible.
  const claim = await prisma.user.updateMany({
    where: { id: user.id, inviteRewardClaimed: false },
    data: {
      inviteRewardClaimed: true,
      inviteRewardClaimedAt: new Date(),
    },
  });
  if (claim.count === 0) {
    return { claimed: false, reason: "race-lost" };
  }

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.invitedBy! },
      data: { points: { increment: INVITER_REWARD } },
    }),
    prisma.pointsHistory.create({
      data: {
        userId: user.invitedBy!,
        amount: INVITER_REWARD,
        type: "invite_reward",
        remark: `Invited ${user.email}`,
      },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { points: { increment: INVITEE_REWARD } },
    }),
    prisma.pointsHistory.create({
      data: {
        userId: user.id,
        amount: INVITEE_REWARD,
        type: "invite_reward",
        remark: "Used invitation code",
      },
    }),
  ]);

  return {
    claimed: true,
    inviterRewarded: INVITER_REWARD,
    inviteeRewarded: INVITEE_REWARD,
  };
}
