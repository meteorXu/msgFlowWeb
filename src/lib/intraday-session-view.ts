import type { IntradayResult } from '@/lib/intraday-signals';

export function emptyIntradaySession(
  date: string,
  windowStart: Date,
  windowEnd: Date,
): IntradayResult {
  return {
    date,
    windowStart: windowStart.toISOString(),
    windowEnd: windowEnd.toISOString(),
    isToday: false,
    channels: [],
    totalSignals: 0,
    buyCount: 0,
    sellCount: 0,
  };
}

export function isSameIntradaySession(
  expectedDate: string,
  next: Pick<IntradayResult, 'date'>,
): boolean {
  return next.date === expectedDate;
}
