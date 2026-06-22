import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { listDigestChannels } from "@/lib/personal-digest";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

// GET /api/digest/channels — 列出当前用户订阅且近 15 小时有内容的频道(无 LLM,驱动前端渐进加载)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const list = await listDigestChannels(session.user.id);
  await logAiCall(session.user.id, "personal_digest", {
    subscribed: list.subscribedCount,
    withContent: list.channels.length,
  });
  return NextResponse.json(list, { headers: { "Cache-Control": "private, no-store" } });
}
