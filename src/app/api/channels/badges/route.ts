import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

// GET /api/channels/badges - Get unread message counts for all channels
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const userId = session.user.id;
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Get all subscriptions with their lastReadAt
    const subscriptions = await prisma.subscription.findMany({
      where: { userId },
      include: {
        channel: {
          include: {
            messages: {
              where: { createdAt: { gte: today } },
              select: { id: true, createdAt: true },
            },
          },
        },
      },
    });

    const badges = subscriptions.map((sub) => {
      const unreadCount = sub.channel.messages.filter(
        (msg) => !sub.lastReadAt || msg.createdAt > sub.lastReadAt
      ).length;

      return {
        channelId: sub.channelId,
        channelName: sub.channel.name,
        unreadCount,
        lastReadAt: sub.lastReadAt?.toISOString() || null,
        lastMessageAt: sub.channel.messages.length > 0
          ? sub.channel.messages[sub.channel.messages.length - 1].createdAt.toISOString()
          : null,
      };
    });

    return NextResponse.json({ badges });
  } catch (error) {
    console.error("Badges API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}