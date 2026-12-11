import { cachedJson, deleteCache } from "@/lib/cache";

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
  "?secid=1.000001&klt=101&fqt=0&lmt=5000&end=20500101&fields1=f1,f2,f3&fields2=f51";

const DATE_LABEL_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 成功结果缓存一小时：交易日历一天只变一次。 */
const CALENDAR_TTL_SECONDS = 3600;
/** 失败结果只挡住短时间内的并发重试，不能让上游抖动持续一小时。 */
const CALENDAR_FAILURE_TTL_SECONDS = 30;

export async function fetchRecentTradingDays(): Promise<string[]> {
  const days = await cachedJson("trading-calendar:days:v4", CALENDAR_TTL_SECONDS, async () => {
    try {
      const response = await fetch(KLINE_URL, {
        headers: { Referer: "https://quote.eastmoney.com/" },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) {
        return cachedJson("trading-calendar:days:fail:v1", CALENDAR_FAILURE_TTL_SECONDS, async () => []);
      }
      const payload = (await response.json()) as {
        data?: { klines?: unknown } | null;
      };
      const klines = payload.data?.klines;
      if (!Array.isArray(klines)) {
        return cachedJson("trading-calendar:days:fail:v1", CALENDAR_FAILURE_TTL_SECONDS, async () => []);
      }
      const days = klines
        .map((line) => (typeof line === "string" ? line.split(",")[0] : ""))
        .filter(isValidDateLabel);
      // 空数组不是合法日历。短缓存后允许下一次请求重新探测上游。
      if (days.length === 0) {
        return cachedJson("trading-calendar:days:fail:v1", CALENDAR_FAILURE_TTL_SECONDS, async () => []);
      }
      return days;
    } catch {
      return cachedJson("trading-calendar:days:fail:v1", CALENDAR_FAILURE_TTL_SECONDS, async () => []);
    }
  });
  if (days.length === 0) {
    // Upstream failures must not occupy the one-hour success cache.
    await deleteCache(["trading-calendar:days:v4"]);
  }
  return days;
}

/** 严格的 YYYY-MM-DD 校验，连 2026-02-30 这种不存在的日期也不会放过。 */
export function isValidDateLabel(value: string): boolean {
  if (!DATE_LABEL_RE.test(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** 某一天是否确实开过市。交易日历取不到时不能把工作日猜成交易日。 */
export function isTradingDate(value: string, tradingDays: string[]): boolean {
  if (!isValidDateLabel(value)) return false;
  return tradingDays.includes(value);
}

/** 把数据库里的归档日期收敛到真实交易日，并保持倒序、去重。 */
export function filterTradingDates(
  archivedDates: string[],
  tradingDays: string[],
): string[] {
  const allowed = new Set(tradingDays.filter(isValidDateLabel));
  return Array.from(new Set(archivedDates))
    .filter((date) => allowed.has(date))
    .sort((a, b) => b.localeCompare(a));
}

export type TradingDateCheck =
  | { status: "none"; date: null }
  | { status: "valid"; date: string }
  | { status: "invalid" | "non_trading" | "unavailable"; date: null };

/**
 * 统一解析回看日期参数。
 *
 * `unavailable` 必须单独存在：日历接口超时和「这天休市」是两件事，
 * 前者返回 503 让调用方重试，后者才是明确的 400。
 */
export function checkTradingDate(
  value: string | null | undefined,
  tradingDays: string[],
): TradingDateCheck {
  const normalized = value?.trim() ?? "";
  if (!normalized) return { status: "none", date: null };
  if (!isValidDateLabel(normalized)) return { status: "invalid", date: null };
  if (tradingDays.length === 0) {
    // 无日期请求仍走实时路径；只有用户明确要求某一天时才需要日历。
    return { status: "unavailable", date: null };
  }
  if (!isTradingDate(normalized, tradingDays)) {
    return { status: "non_trading", date: null };
  }
  return { status: "valid", date: normalized };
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
