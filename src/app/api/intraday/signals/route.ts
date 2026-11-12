import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readArchivedIntraday } from "@/lib/channel-archive";
import { getIntradaySignals } from "@/lib/intraday-signals";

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
  // 带 date 就是查历史归档（每个交易日 09:00 落的那份快照）
  const date = req.nextUrl.searchParams.get("date");
  try {
    const result =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? ((await readArchivedIntraday(date)) ?? (await getIntradaySignals(userId, isVip)))
        : await getIntradaySignals(userId, isVip);
    return NextResponse.json(result);
  } catch (error) {
    console.error("[intraday/signals] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
