import type { BriefWindow } from "@/lib/brief-types";

const BRIEF_START_HOUR = 18;
const BRIEF_END_HOUR = 9;
const BRIEF_END_MINUTE = 30;

export function beijingNow(): Date {
  return new Date();
}

export function toBeijingWallClock(date: Date): Date {
  return new Date(date.getTime() + 8 * 3_600_000);
}

function formatBeijingWallClock(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

function previousWeekdayOffset(day: number): number {
  if (day === 1) return 3;
  if (day === 0) return 2;
  return 1;
}

export function computeBriefWindow(
  now: Date = beijingNow(),
  opts: { endAt?: Date } = {},
): BriefWindow {
  const bj = toBeijingWallClock(now);

  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate();

  const start = new Date(Date.UTC(y, m, d - previousWeekdayOffset(bj.getUTCDay()), BRIEF_START_HOUR, 0, 0));
  const scheduledEnd = new Date(Date.UTC(y, m, d, BRIEF_END_HOUR, BRIEF_END_MINUTE, 0));
  const currentEnd = toBeijingWallClock(opts.endAt ?? now);
  const end = currentEnd.getTime() < scheduledEnd.getTime() ? currentEnd : scheduledEnd;

  const startIso = new Date(start.getTime() - 8 * 3_600_000).toISOString();
  const endIso = new Date(end.getTime() - 8 * 3_600_000).toISOString();

  return {
    startIso,
    endIso,
    startLabel: formatBeijingWallClock(start),
    endLabel: formatBeijingWallClock(end),
  };
}
