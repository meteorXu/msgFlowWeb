import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import { readArchivedIntradayFor } from "@/lib/channel-archive";
import { getIntradaySignals, type IntradayResult } from "@/lib/intraday-signals";
import { readIntradayAuction } from "@/lib/intraday-auction";
import { emptyIntradaySession } from "@/lib/intraday-session-view";
import { getVisibleChannelIds } from "@/lib/subscription-scope";
import {
  beijingDateLabel,
  intradayWindowForTradingDate,
} from "@/lib/session-window";
import { fetchRecentTradingDays, resolveTradingDate } from "@/lib/trading-calendar";

export const dynamic = "force-dynamic";

/**
 * GET /api/intraday/signals
 *
 * 当天（或上一场）各频道实际发生的买卖，按频道分组。
 * 对标「盘后复盘」：一个看收盘后整理的复盘，一个看盘中谁动了手。
 */
export async function GET(req: NextRequest) {
  // 频道内容是付费的 —— 匿名不能拿到。
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "unauthenticated" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const userId = session.user.id;
  const isVip = session.user.isVip === true;
  const isAdmin = session.user.role === "admin";
  // 带 date 就是查历史归档（每个交易日收盘后落的那份快照）。
  //
  // **查不到就 404，不要退回实时数据** —— 拿别的日期的实时数据顶上，
  // 等于显示的是当天而不是用户选的那天。
  const date = req.nextUrl.searchParams.get("date");
  const tradingDays = await fetchRecentTradingDays();
  const channelIds = await getVisibleChannelIds(userId, isVip);
  // The archived payload is read once per request: the existence check and the
  // lookup below need the same session, and reading it twice doubles the
  // ledger work of every historical view.
  const archivedSessions = new Map<string, Promise<IntradayResult | null>>();
  const readArchivedSession = (value: string) => {
    const cached = archivedSessions.get(value);
    if (cached) return cached;
    const pending = readArchivedIntradayFor(value, channelIds, { isAdmin });
    archivedSessions.set(value, pending);
    return pending;
  };
  const dateCheck = await resolveTradingDate(date, tradingDays, async (value) =>
    Boolean(await readArchivedSession(value)),
  );
  if (dateCheck.status === "invalid") {
    return NextResponse.json(
      { error: "invalid_date", message: "日期格式应为 YYYY-MM-DD" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (dateCheck.status === "non_trading") {
    return NextResponse.json(
      { error: "non_trading_day", message: "这一天不是交易日" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  if (dateCheck.status === "unavailable") {
    return NextResponse.json(
      { error: "not_archived", date, message: "这一天没有盘中交易的归档。" },
      { status: 404, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  try {
    const lookup = await loadArchivedOrLive<IntradayResult>(
      dateCheck.status === "valid" ? dateCheck.date : null,
      false,
      (value) => readArchivedSession(value),
      () => getIntradaySignals(userId, isVip, undefined, { isAdmin, channelIds }),
    );
    if (lookup.source === "missing") {
      return NextResponse.json(
        { error: "not_archived", date, message: "这一天没有盘中交易的归档" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    // 无日期的实时入口在 09:25 前会算出上一场。页面本身已经会清空，
    // 但轮询 API 若继续把上一场交给客户端，15 秒后就会覆盖正确的空状态。
    const payload =
      date === null && lookup.source === "live" && !lookup.payload?.isToday
        ? null
        : lookup.payload;
    if (payload === null) {
      const today = beijingDateLabel(new Date());
      const window = intradayWindowForTradingDate(today);
      return NextResponse.json(
        emptyIntradaySession(today, window.start, window.end),
        { headers: { "Cache-Control": "private, no-store" } },
      );
    }
    // The auction wind vane is market data of the same trading day, so the
    // poll returns it with the signals: a page opened before 09:30 picks the
    // list up without a reload.
    const auction = await readIntradayAuction(payload.date).catch(() => null);
    return NextResponse.json({ ...payload, auction }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("[intraday/signals] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
