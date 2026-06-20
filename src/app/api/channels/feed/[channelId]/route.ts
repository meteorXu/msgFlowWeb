import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  loadChannelAccess,
  loadChannelFeed,
  normalizeFeedPageParams,
} from "@/lib/channel-message-service";

// GET /api/channels/feed/[channelId] - Get paginated messages for a channel
export async function GET(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { channelId } = await params;
    const access = await loadChannelAccess(session.user.id, channelId, session.user.isVip);

    if (!access?.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    return NextResponse.json(
      await loadChannelFeed(channelId, access, normalizeFeedPageParams(req.nextUrl.searchParams)),
    );
  } catch (error) {
    console.error("Channels/feed error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
