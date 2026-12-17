import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { refreshDailyRecapKol } from "@/lib/daily-recap";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/**
 * GET/POST /api/cron/daily-recap-refresh
 *
 * 增量刷新最近一份复盘里的「大V观点」。
 *
 * 收盘到次日开盘前（16:00 - 09:00 北京时间），各群还会持续聊复盘。
 * 这个任务每 3 小时跑一次，只把上次刷新之后新增的讨论发给模型做合并，
 * 行情事实那部分一个字都不重算 —— 所以比整份重生成省一个数量级的 token。
 *
 * 窗口之外、或者没有新讨论，都会直接返回 skipped，不调模型。
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const force = req.nextUrl.searchParams.get("force") === "1";

  try {
    const result = await refreshDailyRecapKol({ force });
    return NextResponse.json({
      ok: true,
      ...result,
      finishedAt: new Date().toISOString(),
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
