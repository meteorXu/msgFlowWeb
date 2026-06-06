import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { addMonths, differenceInDays } from "date-fns";
import { annualCost } from "@/lib/subscription-display";

export async function DELETE(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { channelId } = await req.json();

    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
      include: { channel: true },
    });

    if (!subscription) {
      return NextResponse.json({ error: "Not subscribed" }, { status: 400 });
    }

    // Calculate refund based on remaining days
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
      // Clean up the star so the sidebar "常用" section doesn't keep
      // a stale entry for a channel the user just left.
      await tx.channelStar.deleteMany({
        where: { userId: session.user.id, channelId },
      });
      await tx.subscription.delete({
        where: { id: subscription.id },
      });

      if (refundAmount > 0) {
        await tx.user.update({
          where: { id: session.user.id },
          data: { points: { increment: refundAmount } },
        });
        await tx.pointsHistory.create({
          data: {
            userId: session.user.id,
            amount: refundAmount,
            type: "subscription_refund",
            remark: `Cancel ${subscription.channel.name}, refund ${remainingDays} days`,
          },
        });
      }
    });

    return NextResponse.json({ success: true, refundAmount });
  } catch (error) {
    console.error("Failed to unsubscribe:", error);
    return NextResponse.json(
      { error: "Failed to unsubscribe" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { channelId, billingCycle } = await req.json();
    const cycle = billingCycle === "annual" ? "annual" : "monthly";

    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
    });

    if (!channel) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }
    if (!channel.isActive) {
      return NextResponse.json({ error: "该渠道暂不可用" }, { status: 400 });
    }
    if (!channel.isListed) {
      return NextResponse.json({ error: "该渠道已下架，暂不可订阅" }, { status: 400 });
    }

    if (channel.category === "research") {
      return NextResponse.json(
        { error: "智库频道不支持单独订阅，请开通智库 VIP" },
        { status: 400 },
      );
    }

    const existing = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
      select: { expiresAt: true },
    });
    if (existing && (!existing.expiresAt || existing.expiresAt > new Date())) {
      return NextResponse.json({ error: "Already subscribed" }, { status: 400 });
    }

    const cost = cycle === "annual" ? annualCost(channel.monthlyCost) : channel.monthlyCost;
    const durationMonths = cycle === "annual" ? 12 : 1;

    try {
      await prisma.$transaction(async (tx) => {
        const debit = await tx.user.updateMany({
          where: {
            id: session.user.id,
            points: { gte: cost },
          },
          data: { points: { decrement: cost } },
        });

        if (debit.count === 0) {
          throw new Error("INSUFFICIENT_POINTS");
        }

        const now = new Date();
        await tx.subscription.upsert({
          where: {
            userId_channelId: {
              userId: session.user.id,
              channelId,
            },
          },
          update: {
            subscribedAt: now,
            expiresAt: addMonths(now, durationMonths),
            lastReadAt: null,
          },
          create: {
            userId: session.user.id,
            channelId,
            subscribedAt: now,
            expiresAt: addMonths(now, durationMonths),
          },
        });

        await tx.pointsHistory.create({
          data: {
            userId: session.user.id,
            amount: -cost,
            type: cycle === "annual" ? "subscription_annual_cost" : "subscription_monthly_cost",
            remark: cycle === "annual"
              ? `年度订阅 ${channel.name}，8折价 ${cost} 积分`
              : `月度订阅 ${channel.name}`,
          },
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === "INSUFFICIENT_POINTS") {
        return NextResponse.json({ error: "Insufficient points" }, { status: 400 });
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return NextResponse.json({ error: "Already subscribed" }, { status: 400 });
      }
      throw error;
    }

    return NextResponse.json({ success: true, cost, billingCycle: cycle });
  } catch (error) {
    console.error("Failed to subscribe:", error);
    return NextResponse.json(
      { error: "Failed to subscribe" },
      { status: 500 }
    );
  }
}
