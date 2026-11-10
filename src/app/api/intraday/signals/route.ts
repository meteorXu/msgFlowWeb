import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getIntradaySignals } from "@/lib/intraday-signals";

export const dynamic = "force-dynamic";

/**
 * GET /api/intraday/signals
 *
 * 当天（或上一场）各频道实际发生的买卖，按频道分组。
 * 对标「盘后复盘」：一个看收盘后整理的复盘，一个看盘中谁动了手。
 */
export async function GET() {
  // 频道内容是付费的 —— 匿名不能拿到。
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  try {
    const result = await getIntradaySignals();
    return NextResponse.json(result);
  } catch (error) {
    console.error("[intraday/signals] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
