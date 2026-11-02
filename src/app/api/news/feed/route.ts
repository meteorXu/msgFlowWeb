import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadNewsFeed } from "@/lib/news-feed";
import { logError } from "@/lib/server-log";

export const dynamic = "force-dynamic";

/**
 * GET /api/news/feed?limit=30&before=<iso>
 * 7×24 新闻流(登录可用)。只返回打了「新闻」标签的频道消息。
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const limitRaw = Number(sp.get("limit") ?? "30");
  const limit = Number.isFinite(limitRaw) ? limitRaw : 30;
  const before = sp.get("before");

  try {
    const feed = await loadNewsFeed({ limit, before });
    return NextResponse.json(feed, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    logError("news_feed", "failed", error, { before: before ?? null });
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
