import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getResearchChannelDigest, isResearchChannel } from "@/lib/research-channel-digest";

export const dynamic = "force-dynamic";

// GET /api/research/channel-digest/:channelId — 单研究频道近24h摘要(VIP,按频道缓存共享)。
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!session.user.isVip) {
    return NextResponse.json({ error: "vip_required" }, { status: 403 });
  }
  const { channelId } = await params;
  if (!(await isResearchChannel(channelId))) {
    return NextResponse.json({ error: "not_a_research_channel" }, { status: 404 });
  }
  const digest = await getResearchChannelDigest(channelId);
  return NextResponse.json(digest, { headers: { "Cache-Control": "private, no-store" } });
}
