import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPersonalDigest } from "@/lib/personal-digest";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

// GET /api/digest/personal — AI 个性化早晚报(按当前登录用户**订阅**频道生成)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const digest = await getPersonalDigest(session.user.id);
  await logAiCall(session.user.id, "personal_digest", { found: digest.found, subscribed: digest.subscribedCount });
  return NextResponse.json(digest, { headers: { "Cache-Control": "private, no-store" } });
}
