import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

// POST /api/channels/read - Mark a channel as read (update lastReadAt)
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

    // Update lastReadAt for this subscription
    await prisma.subscription.update({
      where: {
        userId_channelId: { userId, channelId },
      },
      data: {
        lastReadAt: new Date(),
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Channels/read error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}