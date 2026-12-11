import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getDailyRecap, readDailyRecap, readLatestDailyRecap } from "@/lib/daily-recap";
import { logAiCall } from "@/lib/ai-usage-log";
import { fetchRecentTradingDays, resolveTradingDate } from "@/lib/trading-calendar";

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
  const tradingDays = await fetchRecentTradingDays();
  const dateCheck = await resolveTradingDate(dateParam, tradingDays, async (value) =>
    Boolean(await readDailyRecap(value)),
  );
  if (dateCheck.status === "invalid") {
    return NextResponse.json({ error: "invalid_date", message: "日期格式应为 YYYY-MM-DD" }, { status: 400 });
  }
  if (dateCheck.status === "non_trading") {
    return NextResponse.json({ error: "non_trading_day", message: "这一天不是交易日" }, { status: 400 });
  }
  if (dateCheck.status === "unavailable") {
    return NextResponse.json(
      { error: "not_ready", date: dateParam, message: "这一天的盘后复盘尚未生成。" },
      { status: 404 },
    );
  }
  const date = dateCheck.status === "valid" ? dateCheck.date : undefined;

  let report = null;
  let isPreviousTradingDay = false;

  try {
    // 页面请求**不**触发现生成。
    // 上下文放宽之后一次生成要 ~110 秒，页面请求会挂在那儿；
    // 而且定时任务每天 15:50 已经会生成，没有理由让第一个打开页面的人来干这件事。
    // 这里只读：当天有就展示当天的，没有就展示上一个交易日的。
    report = await getDailyRecap({ date, allowGenerate: false });
  } catch {
    // 读取失败也走回退，不给用户一个硬错误。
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

  // 群内观点按订阅过滤 —— 频道内容是按订阅售卖的。
  // 管理员不受限：他们要能对任意频道的复盘内容做判断。
  if (report.kolInsights?.length) {
    const subscriptions = await prisma.subscription.findMany({
      where: {
        userId: session.user.id,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        channel: { isActive: true, isListed: true },
      },
      select: { channel: { select: { name: true } } },
    });
    const names = new Set(subscriptions.map((row) => row.channel.name));
    report = {
      ...report,
      kolInsights: report.kolInsights.filter((item) => names.has(item.channel)),
    };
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
