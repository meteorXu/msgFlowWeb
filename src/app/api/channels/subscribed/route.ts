import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSubscriptionMembership } from "@/lib/subscription-display";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const subscriptions = await prisma.subscription.findMany({
      where: {
        userId: session.user.id,
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: new Date() } },
        ],
        channel: {
          isActive: true,
          isListed: true,
          OR: [{ category: null }, { category: { not: "research" } }],
        },
      },
      select: { channelId: true, subscribedAt: true, expiresAt: true },
    });

    return NextResponse.json(
      subscriptions.map((subscription) => ({
        channelId: subscription.channelId,
        subscribedAt: subscription.subscribedAt.toISOString(),
        expiresAt: subscription.expiresAt?.toISOString() ?? null,
        ...getSubscriptionMembership(
          subscription.subscribedAt,
          subscription.expiresAt,
        ),
      })),
    );
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error);
    return NextResponse.json(
      { error: "Failed to fetch subscriptions" },
      { status: 500 }
    );
  }
}
