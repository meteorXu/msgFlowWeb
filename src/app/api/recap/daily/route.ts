import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadRecapReportForUser } from "@/lib/recap-report";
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

  // 页面请求**不**触发生成。
  // 上下文放宽之后一次生成要 ~110 秒，页面请求会挂在那儿；
  // 而且定时任务每天 15:50 已经会生成，没有理由让第一个打开页面的人来干这件事。
  // 这里只读：当天有就展示当天的，没有就展示上一个交易日的。
  //
  // 读取与订阅过滤都走 lib/recap-report —— 与页面（服务端渲染）同一份逻辑，
  // 两边不会给出不一样的内容。
  const { report, isPreviousTradingDay } = await loadRecapReportForUser(session.user.id, { date });

  if (!report) {
    return NextResponse.json(
      { error: "not_ready", message: "盘后复盘尚未生成（收盘后开放）" },
      { status: 404 },
    );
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
