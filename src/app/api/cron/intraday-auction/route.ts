import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { refreshIntradayAuction } from "@/lib/intraday-auction";
import { beijingDateLabel } from "@/lib/session-window";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/cron/intraday-auction[?date=YYYY-MM-DD&force=1]
 *
 * Saves the auction wind vane of the day once. The cron calls it at 09:30 on
 * trading days; the 10:00 slot retries when the first call had no data yet.
 * Without a date it takes today (Beijing).
 */
async function handle(req: NextRequest) {
  const authError = requireBearerSecret(req, "CRON_SECRET");
  if (authError) return authError;

  const param = req.nextUrl.searchParams.get("date");
  const tradingDay = param && param.trim() ? param.trim() : beijingDateLabel(new Date());
  const force = req.nextUrl.searchParams.get("force") === "1";

  try {
    const result = await refreshIntradayAuction(tradingDay, { force });
    return NextResponse.json({
      ok: true,
      tradingDay,
      fetched: result.fetched,
      reason: result.reason ?? null,
      rows: result.snapshot?.rows.length ?? 0,
      updatedAt: result.snapshot?.updatedAt ?? null,
    });
  } catch (error) {
    console.error("[intraday-auction-cron] failed", error);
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
