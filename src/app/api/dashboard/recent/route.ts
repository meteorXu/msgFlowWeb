import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const LIMIT = 5;

// GET /api/dashboard/recent
// Returns the most recent N messages from the user's subscribed channels.
// Used by /dashboard "最近消息" — pulled client-side via SWR.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  // Pull the user's subscription channel ids first (small list).
  // Then the message lookup uses the (channelId, createdAt desc) index
  // for each channel — no cross-channel sort, so no heap merge.
  const subs = await prisma.subscription.findMany({
    where: { userId },
    select: { channelId: true },
  });
  if (subs.length === 0) {
    return NextResponse.json({ messages: [] });
  }
  const channelIds = subs.map((s) => s.channelId);

  // Read ?limit= and clamp.
  const requested = Number(req.nextUrl.searchParams.get("limit") ?? LIMIT);
  const perChannel = Math.max(1, Math.min(20, requested));

  // For each subscribed channel, take N most recent. Sort client-side.
  // This is cheap because:
  //  - channelIds is small (subscriptions of a single user, typically <20)
  //  - per-channel findMany uses the (channelId, createdAt desc) index
  //  - merging 5-20 short arrays in memory
  const grouped = await prisma.message.findMany({
    where: { channelId: { in: channelIds } },
    orderBy: { createdAt: "desc" },
    take: perChannel * channelIds.length, // cap total work
    include: {
      channel: { select: { id: true, name: true, icon: true } },
      imagesList: {
        select: { imageKey: true, ocrText: true },
        take: 1,
      },
    },
  });

  // Sort by createdAt desc and trim
  const sorted = grouped
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
    .slice(0, perChannel);

  return NextResponse.json({
    messages: sorted.map((m) => ({
      id: m.id,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
      channelId: m.channelId,
      channel: m.channel,
      firstImage: m.imagesList[0]
        ? { imageKey: m.imagesList[0].imageKey, ocrText: m.imagesList[0].ocrText }
        : null,
    })),
  });
}
