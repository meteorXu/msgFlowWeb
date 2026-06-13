import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import {
  normalizeResearchQuery,
  searchResearchHistory,
  searchResearchHot,
} from "@/lib/research-search";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!session.user.isVip) {
    return NextResponse.json({ error: "vip_required" }, { status: 403 });
  }

  const query = normalizeResearchQuery(req.nextUrl.searchParams.get("q"));
  if (query.length < 2) {
    return NextResponse.json(
      { error: "query_too_short", message: "请输入至少 2 个字符的个股名称或关键词" },
      { status: 400 },
    );
  }

  const scope = req.nextUrl.searchParams.get("scope") === "history" ? "history" : "hot";
  const result = scope === "history"
    ? await searchResearchHistory(query)
    : await cachedJson(
        `api:research:search:hot:v1:${encodeURIComponent(query.toLowerCase())}`,
        60,
        () => searchResearchHot(query),
      );

  return NextResponse.json(result, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
