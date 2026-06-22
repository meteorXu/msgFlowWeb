import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getChannelDigest, isSubscribedToChannel } from "@/lib/personal-digest";

export const dynamic = "force-dynamic";

// GET /api/digest/channel/:channelId — 单频道近 15 小时摘要(LLM,按频道缓存跨用户共享)。
// 鉴权:必须是当前用户的有效订阅频道,避免非订阅者借接口总结任意频道。
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const { channelId } = await params;
  const allowed = await isSubscribedToChannel(session.user.id, channelId);
  if (!allowed) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const digest = await getChannelDigest(channelId);
  return NextResponse.json(digest, { headers: { "Cache-Control": "private, no-store" } });
}
