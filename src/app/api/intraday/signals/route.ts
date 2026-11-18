import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import { readArchivedIntradayFor } from "@/lib/channel-archive";
import { getIntradaySignals } from "@/lib/intraday-signals";
import { getVisibleChannelIds } from "@/lib/subscription-scope";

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
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const userId = session.user.id;
  const isVip = session.user.isVip === true;
  // 带 date 就是查历史归档（每个交易日收盘后落的那份快照）。
  //
  // **查不到就 404，不要退回实时数据** —— 拿别的日期的实时数据顶上，
  // 等于显示的是当天而不是用户选的那天。
  const date = req.nextUrl.searchParams.get("date");
  try {
    const channelIds = await getVisibleChannelIds(userId, isVip);
    const lookup = await loadArchivedOrLive(
      date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      false,
      (value) => readArchivedIntradayFor(value, channelIds),
      () => getIntradaySignals(userId, isVip),
    );
    if (lookup.source === "missing") {
      return NextResponse.json(
        { error: "not_archived", date, message: "这一天没有盘中交易的归档" },
        { status: 404 },
      );
    }
    return NextResponse.json(lookup.payload);
  } catch (error) {
    console.error("[intraday/signals] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
