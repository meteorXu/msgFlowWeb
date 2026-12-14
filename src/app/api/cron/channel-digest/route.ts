import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { readDigest, refreshIntradayDigest, refreshPlanDigest } from "@/lib/channel-digest";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/channel-digest?kind=plan|intraday
 *
 * 调度看 deploy/debian/msgflow-cron（不要在这里另写一份时间表）：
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
  // Operational recovery only. Scheduled requests never pass this parameter.
  const force = kind === "intraday" && req.nextUrl.searchParams.get("force") === "1";

  try {
    const result =
      kind === "plan" ? await refreshPlanDigest() : await refreshIntradayDigest(undefined, { force });
    const digest = result.digest;
    if (!digest) {
      const existing = await readDigest(kind);
      return NextResponse.json({
        ok: true,
        refreshed: false,
        // 区分开：没素材 / 模型调用失败 / 模型输出解析不了
        reason: result.reason ?? "unknown",
        detail: result.detail,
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
