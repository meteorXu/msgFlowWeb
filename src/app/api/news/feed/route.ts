import { NextRequest, NextResponse } from "next/server";
import { loadNewsFeed } from "@/lib/news-feed";
import { logError } from "@/lib/server-log";

export const dynamic = "force-dynamic";

/**
 * GET /api/news/feed?limit=30&before=<iso>
 *
 * 7×24 快讯流 —— **公开接口(免登录)**。
 *
 * 白名单:只返回打了「新闻」标签(category='news')的频道消息 ——
 * 当前就是「即时消息合集」一个频道。过滤条件写在 loadNewsFeed 的查询里
 * (channel.category = NEWS_CATEGORY),不是靠调用方传参,所以不存在
 * "换个 channelId 就能读到别的频道"的注入面。
 *
 * 免登录意味着这个接口对外可达,因此补了每 IP 频率限制。
 */
const RATE_WINDOW_MS = 60_000;
const RATE_MAX = 30;
const rateHits = new Map<string, { count: number; resetAt: number }>();

function allowRequest(ip: string): boolean {
  const now = Date.now();
  const entry = rateHits.get(ip);
  if (!entry || entry.resetAt <= now) {
    rateHits.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    if (rateHits.size > 5000) rateHits.clear();
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_MAX;
}

function clientIp(req: NextRequest): string {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}

export async function GET(req: NextRequest) {
  const ip = clientIp(req);
  if (!allowRequest(ip)) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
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
