import { Prisma } from "@prisma/client";
import { addMonths, differenceInDays } from "date-fns";
import { prisma } from "@/lib/db";
import { annualCost } from "@/lib/subscription-display";

export type BillingCycle = "monthly" | "annual";

export type SubscriptionErrorCode =
  | "INVALID_REQUEST"
  | "NOT_SUBSCRIBED"
  | "SUBSCRIPTION_NOT_FOUND"
  | "CHANNEL_NOT_FOUND"
  | "CHANNEL_INACTIVE"
  | "CHANNEL_UNLISTED"
  | "RESEARCH_CHANNEL"
  | "ALREADY_SUBSCRIBED"
  | "INSUFFICIENT_POINTS";

export class SubscriptionServiceError extends Error {
  constructor(
    public readonly code: SubscriptionErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SubscriptionServiceError";
  }
}

export interface RefundResult {
  refundAmount: number;
  remainingDays: number;
}

export interface SubscribeResult {
  success: true;
  cost: number;
  billingCycle: BillingCycle;
}

export interface UnsubscribeResult {
  success: true;
  refundAmount: number;
  remainingDays: number;
}

export function normalizeBillingCycle(value: unknown): BillingCycle {
  return value === "annual" ? "annual" : "monthly";
}

export function calculateSubscriptionRefund(input: {
  expiresAt: Date | null;
  subscribedAt: Date;
  monthlyCost: number;
  now?: Date;
}): RefundResult {
  const now = input.now ?? new Date();
  let refundAmount = 0;
  let remainingDays = 0;

  if (input.expiresAt && input.expiresAt > now) {
    remainingDays = differenceInDays(input.expiresAt, now);
    if (remainingDays > 0) {
      const totalDays = Math.max(1, differenceInDays(input.expiresAt, input.subscribedAt));
      const cycleCost = totalDays >= 300 ? annualCost(input.monthlyCost) : input.monthlyCost;
      refundAmount = Math.floor((cycleCost / totalDays) * remainingDays);
    }
  }

  return { refundAmount, remainingDays };
}

async function deleteSubscriptionWithRefund(input: {
  subscription: {
    id: string;
    userId: string;
    channelId: string;
    subscribedAt: Date;
    expiresAt: Date | null;
    channel: {
      name: string;
      monthlyCost: number;
    };
  };
  refundType: string;
  refundRemark: (refund: RefundResult) => string;
}): Promise<UnsubscribeResult> {
  const refund = calculateSubscriptionRefund({
    expiresAt: input.subscription.expiresAt,
    subscribedAt: input.subscription.subscribedAt,
    monthlyCost: input.subscription.channel.monthlyCost,
  });

  await prisma.$transaction(async (tx) => {
    await tx.channelStar.deleteMany({
      where: {
        userId: input.subscription.userId,
        channelId: input.subscription.channelId,
      },
    });
    await tx.subscription.delete({
      where: { id: input.subscription.id },
    });

    if (refund.refundAmount > 0) {
      await tx.user.update({
        where: { id: input.subscription.userId },
        data: { points: { increment: refund.refundAmount } },
      });
      await tx.pointsHistory.create({
        data: {
          userId: input.subscription.userId,
          amount: refund.refundAmount,
          type: input.refundType,
          remark: input.refundRemark(refund),
        },
      });
    }
  });

  return { success: true, ...refund };
}

export async function unsubscribeFromChannel(userId: string, channelId: string): Promise<UnsubscribeResult> {
  const subscription = await prisma.subscription.findUnique({
    where: {
      userId_channelId: {
        userId,
        channelId,
      },
    },
    include: { channel: true },
  });

  if (!subscription) {
    throw new SubscriptionServiceError("NOT_SUBSCRIBED", "Not subscribed");
  }

  return deleteSubscriptionWithRefund({
    subscription,
    refundType: "subscription_refund",
    refundRemark: ({ remainingDays }) =>
      `Cancel ${subscription.channel.name}, refund ${remainingDays} days`,
  });
}

export async function unsubscribeByAdmin(
  adminId: string,
  subscriptionId: unknown,
): Promise<UnsubscribeResult> {
  if (typeof subscriptionId !== "string" || !subscriptionId) {
    throw new SubscriptionServiceError("INVALID_REQUEST", "Invalid request");
  }

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    include: {
      channel: {
        select: { name: true, monthlyCost: true },
      },
    },
  });

  if (!subscription) {
    throw new SubscriptionServiceError("SUBSCRIPTION_NOT_FOUND", "Subscription not found");
  }

  return deleteSubscriptionWithRefund({
    subscription,
    refundType: "admin_subscription_refund",
    refundRemark: ({ remainingDays }) =>
      `Admin ${adminId} canceled ${subscription.channel.name}, refund ${remainingDays} days`,
  });
}

export async function subscribeToChannel(
  userId: string,
  channelId: string,
  billingCycle: unknown,
): Promise<SubscribeResult> {
  const cycle = normalizeBillingCycle(billingCycle);
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
  });

  if (!channel) {
    throw new SubscriptionServiceError("CHANNEL_NOT_FOUND", "Channel not found");
  }
  if (!channel.isActive) {
    throw new SubscriptionServiceError("CHANNEL_INACTIVE", "该渠道暂不可用");
  }
  if (!channel.isListed) {
    throw new SubscriptionServiceError("CHANNEL_UNLISTED", "该渠道已下架，暂不可订阅");
  }
  if (channel.category === "research") {
    throw new SubscriptionServiceError("RESEARCH_CHANNEL", "智库频道不支持单独订阅，请开通智库 VIP");
  }

  const existing = await prisma.subscription.findUnique({
    where: {
      userId_channelId: {
        userId,
        channelId,
      },
    },
    select: { expiresAt: true },
  });
  if (existing && (!existing.expiresAt || existing.expiresAt > new Date())) {
    throw new SubscriptionServiceError("ALREADY_SUBSCRIBED", "Already subscribed");
  }

  const cost = cycle === "annual" ? annualCost(channel.monthlyCost) : channel.monthlyCost;
  const durationMonths = cycle === "annual" ? 12 : 1;

  try {
    await prisma.$transaction(async (tx) => {
      const debit = await tx.user.updateMany({
        where: {
          id: userId,
          points: { gte: cost },
        },
        data: { points: { decrement: cost } },
      });

      if (debit.count === 0) {
        throw new SubscriptionServiceError("INSUFFICIENT_POINTS", "Insufficient points");
      }

      const now = new Date();
      await tx.subscription.upsert({
        where: {
          userId_channelId: {
            userId,
            channelId,
          },
        },
        update: {
          subscribedAt: now,
          expiresAt: addMonths(now, durationMonths),
          lastReadAt: null,
        },
        create: {
          userId,
          channelId,
          subscribedAt: now,
          expiresAt: addMonths(now, durationMonths),
        },
      });

      await tx.pointsHistory.create({
        data: {
          userId,
          amount: -cost,
          type: cycle === "annual" ? "subscription_annual_cost" : "subscription_monthly_cost",
          remark: cycle === "annual"
            ? `年度订阅 ${channel.name}，8折价 ${cost} 积分`
            : `月度订阅 ${channel.name}`,
        },
      });
    });
  } catch (error) {
    if (error instanceof SubscriptionServiceError) throw error;
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new SubscriptionServiceError("ALREADY_SUBSCRIBED", "Already subscribed");
    }
    throw error;
  }

  return { success: true, cost, billingCycle: cycle };
}
