const DAY_MS = 24 * 60 * 60 * 1000;
const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;

function toBeijingWallClock(date: Date): Date {
  return new Date(date.getTime() + BJ_OFFSET_MS);
}

function fromBeijingWallClock(date: Date): Date {
  return new Date(date.getTime() - BJ_OFFSET_MS);
}

function formatBeijing(date: Date): string {
  return date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isWeekendBeijingWallClock(date: Date): boolean {
  const day = date.getUTCDay();
  return day === 0 || day === 6;
}

export function previousTradingDayStartWindow(now: Date = new Date()) {
  const bj = toBeijingWallClock(now);
  let candidate = new Date(Date.UTC(
    bj.getUTCFullYear(),
    bj.getUTCMonth(),
    bj.getUTCDate() - 1,
    0,
    0,
    0,
  ));

  while (isWeekendBeijingWallClock(candidate)) {
    candidate = new Date(candidate.getTime() - DAY_MS);
  }

  const start = fromBeijingWallClock(candidate);
  return {
    start,
    end: now,
    startLabel: formatBeijing(start),
    endLabel: formatBeijing(now),
  };
}

export function rollingLast24HoursWindow(now: Date = new Date()) {
  const start = new Date(now.getTime() - DAY_MS);
  return {
    start,
    end: now,
    startLabel: formatBeijing(start),
    endLabel: formatBeijing(now),
  };
}

export function reportDateKey(prefix: string, d: Date = new Date()): string {
  const bj = toBeijingWallClock(d);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const day = String(bj.getUTCDate()).padStart(2, "0");
  return `${prefix}_${y}${m}${day}`;
}
