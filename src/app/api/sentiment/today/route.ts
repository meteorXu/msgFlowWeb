import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getMarketSentiment } from "@/lib/market-sentiment";

export const dynamic = "force-dynamic";

// GET /api/sentiment/today — AI 情绪温度计人话版(登录可用,非 VIP)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  return NextResponse.json(await getMarketSentiment(), { headers: { "Cache-Control": "private, max-age=120" } });
}
