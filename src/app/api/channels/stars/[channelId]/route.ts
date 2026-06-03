import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

// POST /api/channels/stars/:channelId — toggle star for the current user.
// Returns the new state so the client can update without a refetch:
//   { starred: true, channelId: "..." }
//
// Idempotent: posting twice flips the state. We also verify the user
// is currently subscribed so we don't surface stars for channels the
// user has unsubscribed from (the sidebar won't render them anyway).
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;
  const { channelId } = await params;

  try {
    const subscribed = await prisma.subscription.findUnique({
      where: { userId_channelId: { userId, channelId } },
      select: { id: true },
    });
    if (!subscribed) {
      return NextResponse.json(
        { error: "Not subscribed to this channel" },
        { status: 403 }
      );
    }

    const existing = await prisma.channelStar.findUnique({
      where: { userId_channelId: { userId, channelId } },
      select: { id: true },
    });

    if (existing) {
      await prisma.channelStar.delete({ where: { id: existing.id } });
      return NextResponse.json({ starred: false, channelId });
    } else {
      await prisma.channelStar.create({ data: { userId, channelId } });
      return NextResponse.json({ starred: true, channelId });
    }
  } catch (error) {
    console.error("Channel star toggle error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
