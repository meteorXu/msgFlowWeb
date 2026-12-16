import { NextRequest, NextResponse } from "next/server";
import {
  loadPaperDailyLeaderboard,
  PAPER_DAILY_LEADERBOARD_MAX_ROWS,
} from "@/lib/paper-daily-leaderboard";
import { fetchRecentTradingDays, resolveTradingDate } from "@/lib/trading-calendar";

export const dynamic = "force-dynamic";

/**
 * GET /api/paper/leaderboard?date=YYYY-MM-DD[&limit=N]
 *
 * The leaderboard of the simulation for one trading day: the channels that
 * traded, ranked by the profit of that day.
 *
 * The same kind of record as the scoreboard (`/api/paper/scoreboard`), which
 * ranks the last 30 and 90 days, so it is a public read path as well. The
 * numbers are written by the paper desk, never computed on the page.
 */
export async function GET(req: NextRequest) {
  const dateParam = req.nextUrl.searchParams.get("date")?.trim() || undefined;
  // No limit by default: the board lists every channel that traded that day.
  const limitParam = Number(req.nextUrl.searchParams.get("limit") ?? PAPER_DAILY_LEADERBOARD_MAX_ROWS);
  const limit = Number.isFinite(limitParam)
    ? Math.min(Math.max(Math.trunc(limitParam), 1), PAPER_DAILY_LEADERBOARD_MAX_ROWS)
    : PAPER_DAILY_LEADERBOARD_MAX_ROWS;

  try {
    const tradingDays = await fetchRecentTradingDays();
    const dateCheck = await resolveTradingDate(dateParam, tradingDays, async () => true);
    if (dateCheck.status === "invalid") {
      return NextResponse.json({ error: "invalid_date", message: "日期格式应为 YYYY-MM-DD" }, { status: 400 });
    }
    if (dateCheck.status === "non_trading") {
      return NextResponse.json({ error: "non_trading_day", message: "这一天不是交易日" }, { status: 400 });
    }
    const tradingDate = dateCheck.status === "valid" ? dateCheck.date : undefined;
    if (!tradingDate) {
      return NextResponse.json({ tradingDate: null, rows: [], totalChannels: 0 });
    }
    const board = await loadPaperDailyLeaderboard(tradingDate, limit);
    return NextResponse.json(board, {
      headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=240" },
    });
  } catch (error) {
    console.error("Failed to load the paper daily leaderboard:", error);
    return NextResponse.json({ error: "Failed to load the paper daily leaderboard" }, { status: 500 });
  }
}
