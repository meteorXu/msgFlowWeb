import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { readDigest, refreshIntradayDigest, refreshPlanDigest } from "@/lib/channel-digest";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/channel-digest?kind=plan|intraday
 *
 * 盘前计划每小时汇总一次，盘中交易每 5 分钟汇总一次。
 * 汇总结果落在 SystemSettings，页面直接读 —— 页面不因为 LLM 变慢。
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const kind = req.nextUrl.searchParams.get("kind") === "plan" ? "plan" : "intraday";

  try {
    const digest =
      kind === "plan" ? await refreshPlanDigest() : await refreshIntradayDigest();
    if (!digest) {
      const existing = await readDigest(kind);
      return NextResponse.json({
        ok: true,
        refreshed: false,
        reason: "no_source",
        kind,
        updatedAt: existing?.updatedAt ?? null,
      });
    }
    return NextResponse.json({
      ok: true,
      refreshed: true,
      kind,
      headline: digest.headline,
      points: digest.points.length,
      noise: digest.noiseIds.length,
      sourceCount: digest.sourceCount,
      model: digest.model,
      finishedAt: digest.updatedAt,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
