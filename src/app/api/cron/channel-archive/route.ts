import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { archiveLatestSessions, listArchivedDates } from "@/lib/channel-archive";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/channel-archive
 *
 * 每个交易日 09:00 把两个交易区间的证据复制入表：
 *   - 盘前计划/复盘：上一场收盘 → 此刻，归到即将开盘那一天名下
 *   - 盘中交易信号：刚结束那一场的时段，归到刚结束那一天名下
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  try {
    const result = await archiveLatestSessions();
    return NextResponse.json({
      ok: true,
      planDate: result.planDate,
      intradayDate: result.intradayDate,
      planCount: result.planCount,
      intradayCount: result.intradayCount,
      archivedDates: (await listArchivedDates(10)).length,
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
