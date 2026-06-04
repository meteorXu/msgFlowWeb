/**
 * /api/cron/brief - Vercel cron 触发的早盘一页纸生成。
 *
 * 计划:每天 08:30 Asia/Shanghai 调一次(在 vercel.json 里配)。
 * 幂等:今日 brief 已在缓存里则跳过,只返回状态。
 * 鉴权:读 CRON_SECRET(env),与 /api/cron/wordcloud 一致。
 *
 * 调试:?force=1 强制重生成(仍然走 CRON_SECRET)。
 */

import { NextRequest, NextResponse } from "next/server";
import { getOrGenerateTodayBrief, briefKeyForDate } from "@/lib/brief";

export const dynamic = "force-dynamic";
// LLM call 30s + DB 5s 留余量
export const maxDuration = 60;

async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const force = req.nextUrl.searchParams.get("force") === "1";
  const key = briefKeyForDate();
  const startedAt = new Date().toISOString();

  const result = await getOrGenerateTodayBrief({ force });

  return NextResponse.json({
    ok: result.ok,
    key,
    startedAt,
    finishedAt: new Date().toISOString(),
    regenerated: result.regenerated,
    model: result.brief?.model ?? null,
    inputTokens: result.brief?.inputTokens ?? 0,
    outputTokens: result.brief?.outputTokens ?? 0,
    cost: result.brief?.cost ?? 0,
    error: result.error ?? null,
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
