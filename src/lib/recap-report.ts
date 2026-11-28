import { prisma } from "@/lib/db";
import { getDailyRecap, readLatestDailyRecap } from "@/lib/daily-recap";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/**
 * 读某一天的盘后复盘（服务端用）。
 *
 * 规则跟页面/接口保持一致：
 *   - 当天有就返回当天的；
 *   - 当天没有（还没生成 / 非交易日 / 生成失败）→ 回退到**上一个交易日**那份，
 *     并标出 isPreviousTradingDay。
 *
 * 为什么要在服务端读：复盘的数据本来就躺在库里（cron 生成时写进去的），
 * 而页面之前是「客户端再发一次请求」才拿到 —— 于是首屏 HTML 里只有一句
 * 「正在整理今天的复盘…」，内容要等 JS 跑完才出现。
 * 后果是：任何不等 JS 的渲染方式（无头浏览器、截图工具、巡检脚本、某些
 * 读屏/搜索抓取）看到的都是空的，只有真人在浏览器里等一会儿才看得到
 * （2026-11-28 用户报的「PC 端没内容、移动端正常」就是这个）。
 *
 * 服务端直接读 → 首屏就有内容 ✓，客户端只留交互（分享/导出）。
 */
export async function loadRecapReportForUser(
  userId: string,
  options: { date?: string } = {},
): Promise<{ report: DailyRecapReport | null; isPreviousTradingDay: boolean }> {
  let report: DailyRecapReport | null = null;
  let isPreviousTradingDay = false;

  try {
    report = await getDailyRecap({ date: options.date, allowGenerate: false });
  } catch {
    // 读取失败也走回退，不给用户一个硬错误。
    report = null;
  }

  if (!report) {
    const latest = await readLatestDailyRecap(options.date ? { onOrBefore: options.date } : {});
    if (!latest) return { report: null, isPreviousTradingDay: false };
    report = latest.report;
    isPreviousTradingDay = true;
  }

  return {
    report: await filterRecapBySubscription(report, userId),
    isPreviousTradingDay,
  };
}

/**
 * 群内观点按频道名过滤（纯逻辑，便于测试）。
 *
 * 频道内容是按订阅售卖的：没订阅的频道，其群内观点不出现在复盘里。
 * 行情事实（指数、涨停、资金流）不受影响。
 */
export function filterKolInsightsByChannels(
  report: DailyRecapReport,
  channelNames: ReadonlySet<string>,
): DailyRecapReport {
  if (!report.kolInsights?.length) return report;
  return {
    ...report,
    kolInsights: report.kolInsights.filter((item) => channelNames.has(item.channel)),
  };
}

/**
 * 群内观点按订阅过滤 —— 频道内容是按订阅售卖的。
 * 管理员不受限：他们要能对任意频道的复盘内容做判断。
 */
export async function filterRecapBySubscription(
  report: DailyRecapReport,
  userId: string,
): Promise<DailyRecapReport> {
  if (!report.kolInsights?.length) return report;

  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channel: { select: { name: true } } },
  });
  const names = new Set(subscriptions.map((row) => row.channel.name));
  return filterKolInsightsByChannels(report, names);
}
