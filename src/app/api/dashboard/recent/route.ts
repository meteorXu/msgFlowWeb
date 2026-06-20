import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  loadDashboardRecentMessages,
  normalizeDashboardRecentLimit,
} from "@/lib/dashboard-recent";

export const dynamic = "force-dynamic";

// GET /api/dashboard/recent
// Returns the most recent N messages from the user's subscribed channels.
// Used by /dashboard "最近消息" — pulled client-side via SWR.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const limit = normalizeDashboardRecentLimit(req.nextUrl.searchParams.get("limit"));
  const messages = await loadDashboardRecentMessages(userId, limit);

  return NextResponse.json({ messages });
}
