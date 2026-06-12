import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { deleteCache } from "@/lib/cache";
import { prisma } from "@/lib/db";

// POST /api/channels/read - Mark a channel as read (update lastReadAt)
const MARK_READ_MIN_INTERVAL_MS = 30_000;

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const userId = session.user.id;
    const { channelId } = await req.json();

    if (!channelId) {
      return NextResponse.json({ error: "channelId required" }, { status: 400 });
    }

    const now = new Date();
    const cutoff = new Date(now.getTime() - MARK_READ_MIN_INTERVAL_MS);

    const result = await prisma.subscription.updateMany({
      where: {
        userId,
        channelId,
        OR: [{ lastReadAt: null }, { lastReadAt: { lt: cutoff } }],
      },
      data: {
        lastReadAt: now,
      },
    });

    if (result.count > 0) {
      await deleteCache([`api:channels:badges:v1:${userId}`]);
    }

    return NextResponse.json({ success: true, updated: result.count > 0 });
  } catch (error) {
    console.error("Channels/read error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
