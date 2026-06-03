import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { addMonths, differenceInDays } from "date-fns";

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
        refundAmount = Math.floor((subscription.channel.monthlyCost / 30) * remainingDays);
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

    const { channelId } = await req.json();

    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
    });

    if (!channel) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }

    const user = await prisma.user.findUnique({
      where: { id: session.user.id },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (user.points < channel.monthlyCost) {
      return NextResponse.json({ error: "Insufficient points" }, { status: 400 });
    }

    const existingSubscription = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
    });

    if (existingSubscription) {
      return NextResponse.json({ error: "Already subscribed" }, { status: 400 });
    }

    await prisma.$transaction([
      prisma.subscription.create({
        data: {
          userId: session.user.id,
          channelId,
          expiresAt: addMonths(new Date(), 1),
        },
      }),
      prisma.user.update({
        where: { id: session.user.id },
        data: { points: { decrement: channel.monthlyCost } },
      }),
      prisma.pointsHistory.create({
        data: {
          userId: session.user.id,
          amount: -channel.monthlyCost,
          type: "subscription_cost",
          remark: `Subscribe to ${channel.name}`,
        },
      }),
    ]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Failed to subscribe:", error);
    return NextResponse.json(
      { error: "Failed to subscribe" },
      { status: 500 }
    );
  }
}