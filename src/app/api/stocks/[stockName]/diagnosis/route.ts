import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getStockDiagnosis } from "@/lib/stock-diagnosis";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

// GET /api/stocks/[stockName]/diagnosis — 个股 AI 观点体检卡(登录可用,非 VIP)。
export async function GET(_req: Request, { params }: { params: Promise<{ stockName: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const { stockName: raw } = await params;
  const stockName = decodeURIComponent(raw).trim();
  if (stockName.length < 2) {
    return NextResponse.json(
      { error: "query_too_short", message: "请输入至少 2 个字的股票名" },
      { status: 400 },
    );
  }
  const diagnosis = await getStockDiagnosis(stockName);
  await logAiCall(session.user.id, "stock_diagnosis", { stockName, found: diagnosis.found });
  return NextResponse.json(diagnosis, { headers: { "Cache-Control": "private, max-age=60" } });
}
