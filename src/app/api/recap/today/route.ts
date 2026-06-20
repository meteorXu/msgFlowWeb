import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getMarketRecap } from "@/lib/market-recap";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

// GET /api/recap/today — AI 盘后复盘卡(登录可用,非 VIP)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const recap = await getMarketRecap();
  await logAiCall(session.user.id, "market_recap", { found: recap.found });
  return NextResponse.json(recap, { headers: { "Cache-Control": "private, max-age=120" } });
}
