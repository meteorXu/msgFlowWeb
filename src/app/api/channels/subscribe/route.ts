import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { addMonths } from "date-fns";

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