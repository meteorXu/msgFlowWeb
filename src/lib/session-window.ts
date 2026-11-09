/**
 * 交易时段窗口 —— A 股的时段边界都是北京时间，这里统一换算。
 *
 *   09:00 北京 = 01:00 UTC   （开盘，集合竞价 09:15 起）
 *   15:00 北京 = 07:00 UTC   （收盘）
 *
 * 只按工作日切，不接法定节假日日历 —— 节假日本来就没有消息，
 * 多算一天窗口不会多出内容。
 */

const OPEN_HOUR_UTC = 1; // 09:00 北京
const CLOSE_HOUR_UTC = 7; // 15:00 北京
const DAY_MS = 24 * 3600_000;

function beijingDayStartUtc(now: Date): number {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate());
}

function isWeekend(utcMs: number): boolean {
  const day = new Date(utcMs).getUTCDay();
  return day === 0 || day === 6;
}

/** 往前找到最近的工作日（周六周日跳过）。 */
function previousWeekday(fromUtcMs: number): number {
  let day = fromUtcMs - DAY_MS;
  while (isWeekend(day)) day -= DAY_MS;
  return day;
}

/**
 * 盘前计划的窗口起点：最近一次收盘（15:00 北京）。
 *
 * 收盘后发的计划是为下一场准备的，所以从上一次收盘开始算；
 * 如果今天还没收盘（早上 08:00 打开页面），起点是上一个工作日的收盘点 ——
 * 这样周五晚上发、周一早上看的计划也在窗口里。
 */
export function planWindowStartUtc(now: Date): Date {
  const dayStart = beijingDayStartUtc(now);
  const closeToday = dayStart + CLOSE_HOUR_UTC * 3600_000;
  let start = now.getTime() < closeToday ? previousWeekday(closeToday) : closeToday;
  // 周末看页面：起点回到周五收盘
  while (isWeekend(start)) start -= DAY_MS;
  return new Date(start);
}

/** 盘中交易窗口：今天 09:00 → 现在；还没开盘就取上一场。 */
export function intradayWindow(now: Date): { start: Date; end: Date; isToday: boolean } {
  const dayStart = beijingDayStartUtc(now);
  const openToday = dayStart + OPEN_HOUR_UTC * 3600_000;
  const closeToday = dayStart + CLOSE_HOUR_UTC * 3600_000;

  if (now.getTime() >= openToday) {
    const end = new Date(Math.min(now.getTime(), closeToday));
    return { start: new Date(openToday), end, isToday: true };
  }

  const prev = previousWeekday(dayStart);
  return {
    start: new Date(prev + OPEN_HOUR_UTC * 3600_000),
    end: new Date(prev + CLOSE_HOUR_UTC * 3600_000),
    isToday: false,
  };
}

/** 北京日期标签（YYYY-MM-DD）。 */
export function beijingDateLabel(date: Date): string {
  return new Date(date.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** 人类可读的北京时间标签。 */
export function beijingTimeLabel(date: Date): string {
  return new Date(date.getTime() + 8 * 3600_000).toISOString().slice(11, 16);
}
