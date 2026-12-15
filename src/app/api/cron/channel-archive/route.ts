import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { logError } from "@/lib/server-log";
import {
  archiveIntradaySession,
  archivePlanSession,
  listArchivedDates,
} from "@/lib/channel-archive";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/channel-archive?kind=plan|intraday|all[&date=YYYY-MM-DD]
 *
 * `date` backfills one finished intraday session (a session whose archive row
 * was written empty or lost). It only applies to kind=intraday and only for a
 * trading day that already ended; the scheduled path keeps archiving the last
 * closed session.
 *
 * 把交易区间的证据复制入表，好按日期回溯：
 *   - kind=plan    每个交易日 09:40 调：上一场收盘 → 09:30 的盘前计划，
 *                  归到即将开盘那一天名下
 *   - kind=intraday 每个交易日 15:05 调：刚结束那一场的盘中交易，
 *                  归到刚结束那一天名下
 *   - kind=all     两个都做（手动补数据用）
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const kind = req.nextUrl.searchParams.get("kind") ?? "all";
  const requestedDate = req.nextUrl.searchParams.get("date");

  try {
    if (requestedDate && kind !== "intraday") {
      return NextResponse.json(
        { ok: false, error: "date backfill only supports kind=intraday" },
        { status: 400 },
      );
    }
    const plan = kind === "intraday" ? null : await archivePlanSession();
    const intraday = kind === "plan"
      ? null
      : await archiveIntradaySession(new Date(), requestedDate);
    return NextResponse.json({
      ok: true,
      kind,
      requestedDate,
      planDate: plan?.tradingDate ?? null,
      planCount: plan?.count ?? null,
      intradayDate: intraday?.tradingDate ?? null,
      intradayCount: intraday?.count ?? null,
      archivedDates: (await listArchivedDates(10)).length,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    // A swallowed error leaves only a bare 500 in the response, and the cron
    // log carries no timestamp, so the failure window cannot be reconstructed.
    logError("channel_archive", "archive_failed", error, { kind, requestedDate });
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
