import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { refreshTradingCalendarForToday } from "@/lib/trading-calendar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Daily-rollover task: invalidate the day-scoped trading calendar and read it
 * again so the new day is included before the first market-facing consumer
 * (the 09:30 auction cron, session archives, lookback pickers) asks for it.
 * The calendar cache is keyed by Beijing day, so this is a belt-and-braces
 * refresh on top of the per-day key.
 */
export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "CRON_SECRET");
  if (authError) return authError;

  try {
    const result = await refreshTradingCalendarForToday();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("[trading-calendar-refresh] failed:", error);
    return NextResponse.json({ ok: false, error: "refresh failed" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  return GET(req);
}
