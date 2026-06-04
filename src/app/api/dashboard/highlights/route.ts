/**
 * /api/dashboard/highlights - dashboard 顶部"今日必看 5 条"。
 *
 * 只读消息,无 LLM。SWR 客户端每 60s 轮询一次。
 */

import { NextRequest, NextResponse } from "next/server";
import { gatherDashboardHighlights } from "@/lib/brief-data";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const limit = Math.min(20, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 5)));
  const items = await gatherDashboardHighlights(new Date(), limit);
  return NextResponse.json(
    { items },
    { headers: { "Cache-Control": "no-store" } },
  );
}
