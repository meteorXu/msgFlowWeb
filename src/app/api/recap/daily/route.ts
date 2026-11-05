import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getDailyRecap, readLatestDailyRecap } from "@/lib/daily-recap";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET /api/recap/daily?date=YYYY-MM-DD
 *
 * 盘后复盘(登录可用,非 VIP)。
 *
 * 展示规则：
 *   - 当天已生成 → 展示当天的
 *   - 当天还没生成（收盘前、当天不是交易日、生成失败）
 *     → 回退到**上一个交易日**的复盘，并把 isPreviousTradingDay 标出来
 *
 * 上一个交易日不用查交易日历：只给真正的交易日生成复盘，
 * 所以"最近一份已落库的复盘"天然就是上一个交易日（周末和法定假期都自动对）。
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const dateParam = req.nextUrl.searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;

  let report = null;
  let isPreviousTradingDay = false;

  try {
    report = await getDailyRecap({ date });
  } catch {
    // 生成失败（非交易日、或 LLM 出错）也走回退，不给用户一个硬错误。
    report = null;
  }

  if (!report) {
    const latest = await readLatestDailyRecap(date ? { onOrBefore: date } : {});
    if (!latest) {
      return NextResponse.json(
        { error: "not_ready", message: "盘后复盘尚未生成（收盘后开放）" },
        { status: 404 },
      );
    }
    report = latest.report;
    isPreviousTradingDay = true;
  }

  try {
    await logAiCall(session.user.id, "daily_recap", { date: report.date });
  } catch {
    // 用量记录失败不影响展示
  }

  return NextResponse.json(
    { ...report, isPreviousTradingDay },
    { headers: { "Cache-Control": "private, max-age=120" } },
  );
}
