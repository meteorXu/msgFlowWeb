import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { refreshIntradayAuction } from "@/lib/intraday-auction";
import { beijingDateLabel } from "@/lib/session-window";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The upstream publishes the opening auction after the call auction closes,
 * and the exact minute drifts, sometimes by many minutes. A single 09:30 shot can land before the data
 * exists and leave the day empty until the next fixed slot. Retry within the
 * run: cheap, idempotent (the refresh only writes when it has rows), and the
 * reason of every attempt is logged so a silent no_data stops being invisible.
 */
const RETRY_DELAYS_MS = [0, 60_000, 300_000, 600_000];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function handle(req: NextRequest) {
  const authError = requireBearerSecret(req, "CRON_SECRET");
  if (authError) return authError;

  const param = req.nextUrl.searchParams.get("date");
  const tradingDay = param && param.trim() ? param.trim() : beijingDateLabel(new Date());
  const force = req.nextUrl.searchParams.get("force") === "1";

  let last: Awaited<ReturnType<typeof refreshIntradayAuction>> | null = null;
  let attempts = 0;
  for (let index = 0; index < RETRY_DELAYS_MS.length; index += 1) {
    if (index > 0) await sleep(RETRY_DELAYS_MS[index]!);
    attempts = index + 1;
    try {
      last = await refreshIntradayAuction(tradingDay, { force });
    } catch (error) {
      console.error("[intraday-auction-cron] failed", error);
      return NextResponse.json(
        { ok: false, error: error instanceof Error ? error.message : "failed" },
        { status: 500 },
      );
    }
    // A persisted snapshot (fetched or already saved) ends the retry loop.
    if (last.snapshot && last.snapshot.rows.length > 0) break;
    // A definitive answer (not a trading day, invalid, future) has nothing to retry.
    if (last.reason && last.reason !== "no_data") break;
  }

  if (!last?.snapshot || last.snapshot.rows.length === 0) {
    console.warn("[intraday-auction-cron] no data after retries", {
      tradingDay,
      attempts,
      reason: last?.reason ?? "unknown",
    });
  }

  return NextResponse.json({
    ok: true,
    tradingDay,
    fetched: last?.fetched ?? false,
    reason: last?.reason ?? null,
    rows: last?.snapshot?.rows.length ?? 0,
    updatedAt: last?.snapshot?.updatedAt ?? null,
    attempts,
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
