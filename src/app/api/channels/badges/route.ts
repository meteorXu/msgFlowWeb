import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

// GET /api/channels/badges - Return per-subscription hasUnread flag + timestamps
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const userId = session.user.id;

    const subs = await prisma.subscription.findMany({
      where: { userId },
      select: {
        channelId: true,
        lastReadAt: true,
        channel: { select: { name: true } },
      },
    });

    const ids = subs.map((s) => s.channelId);
    const latest =
      ids.length === 0
        ? []
        : await prisma.message.groupBy({
            by: ["channelId"],
            where: { channelId: { in: ids } },
            _max: { createdAt: true },
          });

    const latestMap = new Map(
      latest.map((l) => [l.channelId, l._max.createdAt])
    );

    const badges = subs.map((s) => {
      const lastMessageAt = latestMap.get(s.channelId) ?? null;
      const hasUnread =
        !!lastMessageAt && (!s.lastReadAt || lastMessageAt > s.lastReadAt);
      return {
        channelId: s.channelId,
        channelName: s.channel.name,
        hasUnread,
        lastMessageAt: lastMessageAt?.toISOString() ?? null,
        lastReadAt: s.lastReadAt?.toISOString() ?? null,
      };
    });

    return NextResponse.json({ badges });
  } catch (error) {
    console.error("Badges API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
