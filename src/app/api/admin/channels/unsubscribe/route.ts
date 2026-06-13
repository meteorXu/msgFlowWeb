import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { differenceInDays } from "date-fns";
import { annualCost } from "@/lib/subscription-display";

export async function DELETE(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { subscriptionId } = await req.json();

    if (!subscriptionId) {
      return new Response("Invalid request", { status: 400 });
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
      return new Response("Subscription not found", { status: 404 });
    }

    const now = new Date();
    let refundAmount = 0;
    let remainingDays = 0;
    if (subscription.expiresAt && subscription.expiresAt > now) {
      remainingDays = differenceInDays(subscription.expiresAt, now);
      if (remainingDays > 0) {
        const totalDays = Math.max(
          1,
          differenceInDays(subscription.expiresAt, subscription.subscribedAt),
        );
        const cycleCost = totalDays >= 300
          ? annualCost(subscription.channel.monthlyCost)
          : subscription.channel.monthlyCost;
        refundAmount = Math.floor((cycleCost / totalDays) * remainingDays);
      }
    }

    await prisma.$transaction(async (tx) => {
      // Drop the star (if any) atomically with the subscription so the
      // user's sidebar "常用" section doesn't keep a stale entry.
      await tx.channelStar.deleteMany({
        where: {
          userId: subscription.userId,
          channelId: subscription.channelId,
        },
      });
      await tx.subscription.delete({
        where: { id: subscriptionId },
      });

      if (refundAmount > 0) {
        await tx.user.update({
          where: { id: subscription.userId },
          data: { points: { increment: refundAmount } },
        });
        await tx.pointsHistory.create({
          data: {
            userId: subscription.userId,
            amount: refundAmount,
            type: "admin_subscription_refund",
            remark: `Admin ${adminId} canceled ${subscription.channel.name}, refund ${remainingDays} days`,
          },
        });
      }
    });

    return Response.json({ success: true, refundAmount, remainingDays });
  } catch (error) {
    console.error("Failed to unsubscribe:", error);
    return new Response("Failed to delete", { status: 500 });
  }
}
