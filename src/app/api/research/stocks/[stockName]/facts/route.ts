import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { normalizeResearchQuery, searchResearchHot } from "@/lib/research-search";
import { persistStockFacts, readStockFacts } from "@/lib/stock-facts";

export const dynamic = "force-dynamic";

async function requireVip() {
  const session = await auth();
  if (!session?.user) {
    return { ok: false as const, response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }) };
  }
  if (!session.user.isVip) {
    return { ok: false as const, response: NextResponse.json({ error: "vip_required" }, { status: 403 }) };
  }
  return { ok: true as const };
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ stockName: string }> },
) {
  const gate = await requireVip();
  if (!gate.ok) return gate.response;

  const { stockName: rawStockName } = await params;
  const stockName = normalizeResearchQuery(decodeURIComponent(rawStockName));
  if (stockName.length < 2) {
    return NextResponse.json(
      { error: "query_too_short", message: "请输入至少 2 个字符的个股名称或关键词" },
      { status: 400 },
    );
  }

  const hot = await searchResearchHot(stockName);
  await persistStockFacts(stockName, hot.items);
  const facts = await readStockFacts(stockName);

  return NextResponse.json(
    {
      stockName,
      hotCount: hot.items.length,
      factCount: facts.length,
      facts,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
