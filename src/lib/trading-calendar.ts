import { cachedJson } from "@/lib/cache";

/**
 * 真实交易日历。
 *
 * 为什么不能只按工作日算：
 * 周中也有法定假日。只跳周末的话，节假日后的第一个交易日，
 * 窗口起点会算错 —— 比如周二休市，周三早上的窗口会从周二收盘算起，
 * 把周一晚上发出来的计划整段漏掉。
 *
 * 数据来源：东方财富的指数日线接口。返回的日期就是**实际有交易的那些天** ——
 * 周末和法定假日都不在里面，一次请求就够。
 *
 *   https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.000001&klt=101
 *
 * 取不到就退回「只跳周末」的近似（见 session-window.ts 的回退分支）。
 */

const KLINE_URL =
  "https://push2his.eastmoney.com/api/qt/stock/kline/get" +
  "?secid=1.000001&klt=101&fqt=0&lmt=40&end=20500101&fields1=f1,f2,f3&fields2=f51";

/** 缓存一小时：交易日历一天只变一次。 */
const CALENDAR_TTL_SECONDS = 3600;

export async function fetchRecentTradingDays(): Promise<string[]> {
  return cachedJson("trading-calendar:days", CALENDAR_TTL_SECONDS, async () => {
    try {
      const response = await fetch(KLINE_URL, {
        headers: { Referer: "https://quote.eastmoney.com/" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        data?: { klines?: unknown } | null;
      };
      const klines = payload.data?.klines;
      if (!Array.isArray(klines)) return [];
      return klines
        .map((line) => (typeof line === "string" ? line.split(",")[0] : ""))
        .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day));
    } catch {
      return [];
    }
  });
}

/** 某个北京日期 15:00（收盘）对应的 UTC 时刻。 */
export function beijingCloseUtcFor(day: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  // 15:00 北京 = 07:00 UTC
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 7, 0, 0));
}

/**
 * 「收盘时间已经过去」的最后一个交易日 —— 盘前计划窗口的起点。
 *
 *   11-09 22:16（周一收盘后）→ 11-09 15:00
 *   11-10 08:00（周二开盘前）→ 11-09 15:00
 *   11-10 10:00（周二盘中）  → 11-09 15:00
 *   周二休市，周三 08:00      → 11-09 15:00（周一晚上发的计划不能漏）
 */
export async function lastClosedSessionUtc(now: Date): Promise<string | null> {
  const days = await fetchRecentTradingDays();
  if (days.length === 0) return null;

  const nowMs = now.getTime();
  let candidate: string | null = null;
  for (const day of days) {
    const close = beijingCloseUtcFor(day);
    if (!close) continue;
    if (close.getTime() <= nowMs) candidate = day;
    else break;
  }
  return candidate;
}
