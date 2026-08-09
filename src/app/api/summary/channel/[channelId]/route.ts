import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canViewTodayChannelSummary, getTodayChannelSummary } from "@/lib/channel-today-summary";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const { channelId } = await params;
  const allowed = await canViewTodayChannelSummary(session.user.id, session.user.isVip === true, channelId);
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const summary = await getTodayChannelSummary(channelId);
  return NextResponse.json(summary, { headers: { "Cache-Control": "private, no-store" } });
}
