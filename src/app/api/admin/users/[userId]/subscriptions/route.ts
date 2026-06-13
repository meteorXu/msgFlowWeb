import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { differenceInDays } from "date-fns";
import { annualCost, getSubscriptionMembership } from "@/lib/subscription-display";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { userId } = await params;

  try {
    const subscriptions = await prisma.subscription.findMany({
      where: { userId },
      include: {
        channel: {
          select: { id: true, name: true, icon: true, monthlyCost: true, category: true, isListed: true, isActive: true },
        },
      },
      orderBy: { subscribedAt: "desc" },
    });

    const now = new Date();
    const formatted = subscriptions.map((sub) => {
      const membership = getSubscriptionMembership(sub.subscribedAt, sub.expiresAt);
      let refundAmount = 0;
      let remainingDays = 0;
      if (sub.expiresAt && sub.expiresAt > now) {
        remainingDays = differenceInDays(sub.expiresAt, now);
        if (remainingDays > 0) {
          const totalDays = Math.max(1, differenceInDays(sub.expiresAt, sub.subscribedAt));
          const cycleCost = totalDays >= 300
            ? annualCost(sub.channel.monthlyCost)
            : sub.channel.monthlyCost;
          refundAmount = Math.floor((cycleCost / totalDays) * remainingDays);
        }
      }

      return {
        id: sub.id,
        channelId: sub.channelId,
        channelName: sub.channel.name,
        channelIcon: sub.channel.icon,
        channelMonthlyCost: sub.channel.monthlyCost,
        channelCategory: sub.channel.category,
        channelListed: sub.channel.isListed,
        channelActive: sub.channel.isActive,
        subscribedAt: sub.subscribedAt.toISOString(),
        expiresAt: sub.expiresAt?.toISOString() ?? null,
        membershipLabel: membership.membershipLabel,
        billingCycle: membership.billingCycle,
        refundAmount,
        remainingDays,
      };
    });

    return Response.json(formatted);
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}
