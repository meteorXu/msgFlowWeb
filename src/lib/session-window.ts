import { fetchQuoteTradingDay } from "@/lib/market-data";
import {
  beijingCloseUtcFor,
  fetchRecentTradingDays,
} from "@/lib/trading-calendar";

/**
 * 交易时段窗口 —— A 股的时段边界都是北京时间，这里统一换算。
 *
 *   09:00 北京 = 01:00 UTC   （开盘，集合竞价 09:15 起）
 *   15:00 北京 = 07:00 UTC   （收盘）
 *
 * 「哪一天是交易日」问的是真实日历，不是「不是周末就行」——
 * 周中也有法定假日，见 trading-calendar.ts。
 *
 * 计算部分是纯函数（*From），日历是参数；外面那两个 async 包装负责取日历。
 */

const OPEN_HOUR_UTC = 1; // 09:00 北京（普通市场阶段）
const CLOSE_HOUR_UTC = 7; // 15:00 北京
/**
 * 盘中交易信号的实际采集起点：09:25 北京。
 *
 * 09:00-09:25 是开盘前的集合竞价准备时段，群里的计划/复盘容易和
 * 当天动作混在一起；09:25 之后才把消息归入当天盘中信号。
 * 这个边界只用于 intradayWindowFrom / intradayWindowForTradingDate，
 * 盘前计划仍到 09:30，首次盘中汇总也仍是 09:30。
 */
const INTRADAY_SIGNAL_START_HOUR_UTC = 1 + 25 / 60; // 09:25 北京
/**
 * 盘前计划的截止时刻：09:30 北京（集合竞价的尾声）。
 *
 * 之前是 09:00 —— 09:00~09:30 这半小时（集合竞价）发的计划
 * 落在窗口外，汇总里也没有，信号和结论对不上。
 * 窗口、汇总、归档三处一起挪到 09:30。
 */
const PLAN_END_HOUR_UTC = 1.5; // 09:30 北京
/**
 * 盘中汇总的第一次触发时刻：09:30 北京时间。
 *
 * 09:25 起收当天盘中信号，09:30 前不生成当天汇总；
 * 那几分钟里库里还躺着上一场 15:06 写下的那份，
 * 读出来就是「上一场的快照冒充今天」。
 */
const INTRADAY_FIRST_DIGEST_HOUR = 9.5;
const DAY_MS = 24 * 3600_000;

function beijingDayStartUtc(now: Date): number {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate());
}

function isWeekend(utcMs: number): boolean {
  const day = new Date(utcMs).getUTCDay();
  return day === 0 || day === 6;
}

/** 往前找到最近的工作日（周六周日跳过）。仅作为日历取不到时的回退。 */
function previousWeekday(fromUtcMs: number): number {
  let day = fromUtcMs - DAY_MS;
  while (isWeekend(day)) day -= DAY_MS;
  return day;
}

/** 把 "YYYY-MM-DD" 换算成那天的 00:00 UTC。 */
function dayLabelToUtcMidnight(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

/** 在交易日列表里找严格早于 date 的最后一个交易日。 */
function previousTradingDay(days: string[], date: string): number | null {
  let found: number | null = null;
  for (const day of days) {
    if (day >= date) break;
    const midnight = dayLabelToUtcMidnight(day);
    if (midnight !== null) found = midnight;
  }
  return found;
}

/**
 * 盘前计划的窗口起点：当前这一场之前的那个交易日的收盘。
 *
 * 起点取「收盘时间已经过去的最后一个交易日」——
 *   11-09 22:16（周一收盘后）→ 11-09 15:00
 *   11-10 08:00（周二开盘前）→ 11-09 15:00
 *   周二休市、周三 08:00      → 11-09 15:00（周一晚上发的计划不能漏）
 */
export function planWindowStartFrom(days: string[], now: Date): Date {
  const nowMs = now.getTime();
  let candidate: string | null = null;
  for (const day of days) {
    const close = beijingCloseUtcFor(day);
    if (!close) continue;
    if (close.getTime() <= nowMs) candidate = day;
    else break;
  }
  if (candidate) {
    const close = beijingCloseUtcFor(candidate);
    if (close) return close;
  }

  // 日历取不到：退回「只跳周末」的近似
  const dayStart = beijingDayStartUtc(now);
  const closeToday = dayStart + CLOSE_HOUR_UTC * 3600_000;
  let start = nowMs < closeToday ? previousWeekday(closeToday) : closeToday;
  while (isWeekend(start)) start -= DAY_MS;
  return new Date(start);
}

/**
 * 盘中交易窗口：当天 09:25 → 现在；还没到 09:25 就取上一场。
 *
 * 休市日取最近一个已收盘的交易日 —— 「今天是不是交易日」也问真实日历。
 */
export function intradayWindowFrom(
  days: string[],
  now: Date,
  todayIsTrading?: boolean,
): { start: Date; end: Date; isToday: boolean } {
  const dayStart = beijingDayStartUtc(now);
  const openToday = dayStart + INTRADAY_SIGNAL_START_HOUR_UTC * 3600_000;
  const closeToday = dayStart + CLOSE_HOUR_UTC * 3600_000;
  const todayLabel = beijingDateLabel(now);
  // 「今天是不是交易日」优先用行情接口给的答案 ——
  // 日线列表只列已收盘的日子，盘中它答不了这个问题。
  const isTradingToday =
    todayIsTrading ??
    (days.length > 0 ? days.includes(todayLabel) : !isWeekend(dayStart));

  if (isTradingToday) {
    if (now.getTime() >= openToday) {
      return {
        start: new Date(openToday),
        end: new Date(Math.min(now.getTime(), closeToday)),
        isToday: true,
      };
    }
    // 还没开盘：取上一个交易日
    const prev = previousTradingDay(days, todayLabel) ?? previousWeekday(dayStart);
    return {
      start: new Date(prev + INTRADAY_SIGNAL_START_HOUR_UTC * 3600_000),
      end: new Date(prev + CLOSE_HOUR_UTC * 3600_000),
      isToday: false,
    };
  }

  // 今天休市：展示最近一个已收盘的交易日
  let prev: number | null = null;
  for (const day of days) {
    const close = beijingCloseUtcFor(day);
    if (!close) continue;
    if (close.getTime() <= now.getTime()) prev = close.getTime();
    else break;
  }
  if (prev === null) prev = previousWeekday(dayStart);
  return {
    start: new Date(
      prev - (CLOSE_HOUR_UTC - INTRADAY_SIGNAL_START_HOUR_UTC) * 3600_000,
    ),
    end: new Date(prev),
    isToday: false,
  };
}

/**
 * 盘前计划的窗口。
 *
 * 起点：当前这一场之前的那个交易日的收盘。
 * 终点：**开盘**。盘中（09:00-15:00）发布的消息不算盘前计划 ——
 * 那段时间各群聊的是当天，不是次日；收盘之后到次日开盘前发布的才是计划。
 */
/**
 * 某个交易日的盘前计划窗口：上一场收盘 → 该场开盘。
 *
 * 归档和历史回溯用这个 —— 事后按「上一场收盘」反查很容易算错，
 * 尤其跨周末和节假日。
 */
export async function planWindowForTradingDate(
  tradingDate: string,
): Promise<{ start: Date; end: Date }> {
  const days = await fetchRecentTradingDays();
  const midnight = dayLabelToUtcMidnight(tradingDate);
  const end = new Date(
    (midnight ?? beijingDayStartUtc(new Date())) + PLAN_END_HOUR_UTC * 3600_000,
  );

  // 上一场收盘：优先用交易日历里的前一个交易日
  let prevMidnight: number | null = null;
  for (const day of days) {
    if (day >= tradingDate) break;
    const value = dayLabelToUtcMidnight(day);
    if (value !== null) prevMidnight = value;
  }
  if (prevMidnight === null) {
    prevMidnight = previousWeekday(midnight ?? beijingDayStartUtc(new Date()));
  }
  return {
    start: new Date(prevMidnight + CLOSE_HOUR_UTC * 3600_000),
    end,
  };
}

/** 某个交易日的盘中时段：09:25 → 15:00（北京）。 */
export function intradayWindowForTradingDate(tradingDate: string): {
  start: Date;
  end: Date;
} {
  const midnight = dayLabelToUtcMidnight(tradingDate) ?? beijingDayStartUtc(new Date());
  return {
    start: new Date(midnight + INTRADAY_SIGNAL_START_HOUR_UTC * 3600_000),
    end: new Date(midnight + CLOSE_HOUR_UTC * 3600_000),
  };
}

export async function planWindow(now: Date): Promise<{ start: Date; end: Date }> {
  const days = await fetchRecentTradingDays();
  const quoteDay = await fetchQuoteTradingDay();
  const todayLabel = beijingDateLabel(now);
  const isTradingToday = quoteDay
    ? quoteDay === todayLabel
    : days.length > 0
      ? days.includes(todayLabel)
      : !isWeekend(beijingDayStartUtc(now));

  const dayStart = beijingDayStartUtc(now);
  const openToday = dayStart + OPEN_HOUR_UTC * 3600_000;
  const closeToday = dayStart + CLOSE_HOUR_UTC * 3600_000;

  if (isTradingToday && now.getTime() >= closeToday) {
    // 收盘后：今晚发的计划，为下一场准备
    return { start: new Date(closeToday), end: now };
  }

  const start = planWindowStartFrom(days, now);
  if (isTradingToday && now.getTime() >= openToday) {
    // 盘中：只保留开盘前（09:30 前）发布的那些
    return { start, end: new Date(dayStart + PLAN_END_HOUR_UTC * 3600_000) };
  }
  return { start, end: now };
}

export async function intradayWindow(now: Date): Promise<{
  start: Date;
  end: Date;
  isToday: boolean;
}> {
  const days = await fetchRecentTradingDays();
  const quoteDay = await fetchQuoteTradingDay();
  const todayIsTrading = quoteDay ? quoteDay === beijingDateLabel(now) : undefined;
  return intradayWindowFrom(days, now, todayIsTrading);
}

/**
 * 盘中交易汇总时段：09:30-15:00（北京时间）。
 *
 * 下界是 09:30 而不是 09:00 —— 和 cron 的首次触发（30 9-14 * * 1-5）对齐。
 * 09:00-09:30 这半小时里库里还是上一场收盘时写下的那份汇总，
 * 这时候重跑一遍既没有新信号，又会让旧内容被盖上今天的时间戳。
 *
 * 注意：信号的采集窗口从 09:25 起（intradayWindowFrom 用
 * INTRADAY_SIGNAL_START_HOUR_UTC），这里卡的只是汇总。
 *
 * 只有这段时间才该跑盘中交易的汇总 —— 收盘后各群聊的是「明天怎么办」，
 * 那是盘前计划的事，不该混进盘中的动作里。
 */
export function inIntradayWindow(now: Date = new Date()): boolean {
  const hour = beijingHourOf(now);
  return hour >= INTRADAY_FIRST_DIGEST_HOUR && hour < 15;
}

/**
 * 今天第一份盘中汇总是否已经到点（09:30 之后）。
 *
 * 页面用它做一道显式闸门：没到点就不给汇总，
 * 而不是去库里碰运气读上一场剩下的那份。
 */
export function intradayDigestStarted(now: Date = new Date()): boolean {
  return beijingHourOf(now) >= INTRADAY_FIRST_DIGEST_HOUR;
}

/**
 * 盘前计划时段：15:00（收盘）→ 次日 09:30（集合竞价尾声）。
 *
 * 这段时间各群发的是「明天怎么打算」—— 盘前计划的汇总只该在这段时间跑。
 *
 * 09:30 这一分钟是**闭区间**：cron 写的是 `30 9 * * *`，实际触发在
 * 09:30:01。原来写成 `hour < 9.5` 会把 09:30 之后全部判成窗口外，
 * 那轮 09:30 的汇总每次都返回 outside_window 空转 —— 而它正是唯一
 * 能覆盖 08:00-09:30 那半小时计划的一轮。
 */
export function inPlanWindow(now: Date = new Date()): boolean {
  const hour = beijingHourOf(now);
  // 盘前时段：15:00 → 09:30:59（09:31 起交给盘中）
  return hour >= 15 || hour < 9.5 + 1 / 60;
}

/**
 * 这份汇总是不是当前这一场的。
 *
 * 收盘之后窗口就切到下一场了，而下一场的汇总要到凌晨才跑出来 ——
 * 这时候手上那份是**刚收完那一场**的，拿它顶替就是错的。
 * 判断办法：汇总的生成时间要在这一场窗口开始之后。
 */
export function digestCoversWindow(
  updatedAt: string,
  windowStart: string,
): boolean {
  const start = new Date(windowStart).getTime();
  const at = new Date(updatedAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(at)) return false;
  return at >= start;
}

/**
 * 盘前计划汇总的下一次触发时间（北京时间 HH:mm）。
 *
 * 汇总一天三次，和 deploy/debian/msgflow-cron 的
 * `0 0 * * *` / `0 8 * * *` / `30 9 * * *` 对齐：
 * 凌晨 0 点、早上 8:00、早上 9:30（收盘到开盘前的三档递进覆盖）。
 */
export function nextPlanDigestRunLabel(now: Date = new Date()): string {
  const hour = beijingHourOf(now);
  if (hour < 8) return "08:00";
  if (hour < 9.5) return "09:30";
  return "00:00";
}

/**
 * 盘中汇总的下一次触发时间（北京时间 HH:mm）。
 *
 * 和 deploy/debian/msgflow-cron 的显式调度对齐：
 * 09:30 / 10:00 / 10:30 / 11:00 / 11:30 / 13:30 / 14:30 各一次。
 * 14:30 之后当天不再跑，下一份是下一交易日 09:30。
 */
export function nextIntradayDigestRunLabel(now: Date = new Date()): string {
  const hour = beijingHourOf(now);
  const schedule = [9.5, 10, 10.5, 11, 11.5, 13.5, 14.5];
  const next = schedule.find((slot) => slot > hour);
  if (next === undefined) return "下一交易日 09:30";
  const hh = String(Math.floor(next)).padStart(2, "0");
  const mm = next % 1 === 0 ? "00" : "30";
  return `${hh}:${mm}`;
}
/** 北京时间的「小时数」（含小数，用来卡边界）。 */
function beijingHourOf(now: Date): number {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return bj.getUTCHours() + bj.getUTCMinutes() / 60;
}

/** 北京日期标签（YYYY-MM-DD）。 */
export function beijingDateLabel(date: Date): string {
  const t = date.getTime();
  if (!Number.isFinite(t)) return "";
  return new Date(t + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * Date label for a value READ FROM THE DATABASE. TIMESTAMP columns store the
 * Beijing wall clock, which node-pg reads back as that wall clock labelled
 * UTC - so the ISO string is already the Beijing label and no +8 shift is
 * wanted. Use this (not beijingDateLabel) for persisted timestamps; keep
 * beijingDateLabel for the live clock (new Date()), which is a real UTC
 * instant.
 */
export function dbDateLabel(date: Date): string {
  const t = date.getTime();
  if (!Number.isFinite(t)) return "";
  return date.toISOString().slice(0, 10);
}

/** dbDateLabel with the HH:MM minute, for one-minute bar alignment. */
export function dbMinuteLabel(date: Date): string {
  const t = date.getTime();
  if (!Number.isFinite(t)) return "";
  return date.toISOString().slice(0, 16).replace("T", " ");
}

/** 人类可读的北京时间标签。 */
export function beijingTimeLabel(date: Date): string {
  const t = date.getTime();
  if (!Number.isFinite(t)) return "";
  return new Date(t + 8 * 3600_000).toISOString().slice(11, 16);
}
