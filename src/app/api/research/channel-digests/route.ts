import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { listResearchDigestChannels } from "@/lib/research-channel-digest";

export const dynamic = "force-dynamic";

// GET /api/research/channel-digests — 列出近24h有内容的研究频道(VIP,无 LLM,驱动渐进加载)。
export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!session.user.isVip) {
    return NextResponse.json({ error: "vip_required" }, { status: 403 });
  }
  const list = await listResearchDigestChannels();
  return NextResponse.json(list, { headers: { "Cache-Control": "private, no-store" } });
}
