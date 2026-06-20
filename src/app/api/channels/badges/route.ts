import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadChannelBadges } from "@/lib/channel-list-service";

export const dynamic = "force-dynamic";

// GET /api/channels/badges - Return per-subscription hasUnread flag + timestamps.
// Single round-trip: subscription join channel join latest-message subquery.
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  try {
    const badges = await loadChannelBadges(userId);

    return NextResponse.json({ badges });
  } catch (error) {
    console.error("Badges API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
