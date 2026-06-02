import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    const channels = await prisma.channel.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: { subscriptions: true },
        },
      },
    });

    const ids = channels.map((c) => c.id);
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

    const result = channels.map((ch) => ({
      ...ch,
      subscriberCount: ch._count.subscriptions,
      latestMessageAt: latestMap.get(ch.id)?.toISOString() || null,
    }));

    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to fetch channels:", error);
    return NextResponse.json(
      { error: "Failed to fetch channels" },
      { status: 500 }
    );
  }
}
