import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getHotThemes } from "@/lib/hot-themes";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

// GET /api/themes/today — AI 今日题材一图看懂(登录可用,非 VIP)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const themes = await getHotThemes();
  await logAiCall(session.user.id, "hot_themes", { found: themes.found });
  return NextResponse.json(themes, { headers: { "Cache-Control": "private, max-age=120" } });
}
