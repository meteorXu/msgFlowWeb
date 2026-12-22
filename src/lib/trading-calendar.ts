import { cachedJson, deleteCache } from "@/lib/cache";

/**
 * A-share trading calendar.
 *
 * The calendar is used for two different purposes:
 *   1. strict validation when an upstream quote source is available;
 *   2. safe historical lookback when every upstream source is temporarily down.
 *
 * A failed calendar request must not make already archived sessions disappear.
 * It also must not turn a weekend or a known holiday into a trading day.
 */

/**
 * The cache key is scoped to the Beijing calendar day. A cached calendar may
 * never straddle the daily rollover: a calendar fetched late Sunday must not
 * still be the answer on Monday morning (that exact staleness made 2026-12-21
 * read as a non-trading day although every provider already listed it). Keying
 * by day gives each rollover a fresh read for free and keeps the TTL honest.
 */
function calendarCacheKey(): string {
  return `trading-calendar:days:v7:${beijingDayLabelForKey()}`;
}
const CALENDAR_FAILURE_CACHE_KEY = "trading-calendar:days:fail:v2";
/** One hour, and never longer than the rest of the Beijing day. */
const CALENDAR_TTL_SECONDS = 3600;
const CALENDAR_FAILURE_TTL_SECONDS = 30;

function beijingDayLabelForKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// Provider endpoints are verified against the live services: the
// `fqkline/get` route answers `{"msg":"param error"}` and the
// `quotes.sina.cn` route answers `null`, which left the calendar empty and
// silently disabled every session archive. These two forms were re-measured
// from the production host on 2026-12-15 and both include the current
// trading day.
const EASTMONEY_URL =
  "https://push2his.eastmoney.com/api/qt/stock/kline/get" +
  "?secid=1.000001&klt=101&fqt=0&lmt=5000&end=20500101&fields1=f1,f2,f3&fields2=f51";
const TENCENT_URL =
  "https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=sh000001,day,,,640";
const SINA_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData" +
  "?symbol=sh000001&scale=240&ma=no&datalen=5000";

const DATE_LABEL_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  weekday: "short",
});

export type CalendarProvider = {
  name: "eastmoney" | "tencent" | "sina" | "hithink";
  url: string;
  headers?: Record<string, string>;
};

export const CALENDAR_PROVIDERS: CalendarProvider[] = [
  { name: "eastmoney", url: EASTMONEY_URL, headers: { Referer: "https://quote.eastmoney.com/" } },
  { name: "tencent", url: TENCENT_URL },
  { name: "sina", url: SINA_URL },
];

/**
 * The official Tonghuashun calendar.
 *
 * The three public sources are index klines scraped from three sites, and
 * they fail independently - on 2026-12-16 the calendar was unavailable in the
 * afternoon and every session archive silently skipped itself. The official
 * service answers with the trading days of the last year and is one request.
 *
 * The key is read from the environment when the provider is built, never at
 * module level: the provider list is exported and printed by the tests, and a
 * credential must not end up in a log line.
 */
const HITHINK_CALENDAR_URL =
  "https://fuyao.aicubes.cn/api/a-share/calendar/trading-days";

export function hithinkCalendarProvider(): CalendarProvider | null {
  const apiKey = process.env.HITHINK_FINANCE_API_KEY?.trim();
  if (!apiKey) return null;
  return {
    name: "hithink",
    url: HITHINK_CALENDAR_URL,
    headers: { "X-api-key": apiKey },
  };
}

/**
 * Every calendar source that is available right now.
 *
 * The official source comes first: it is the one that answers with the
 * trading days themselves and not with an index kline. The three public
 * sources stay as the fallback, so a missing key or an outage of the
 * official service changes nothing.
 */
export function calendarProviders(): CalendarProvider[] {
  const official = hithinkCalendarProvider();
  return official ? [official, ...CALENDAR_PROVIDERS] : CALENDAR_PROVIDERS;
}

const PROVIDERS = CALENDAR_PROVIDERS;

function uniqueValidDates(values: unknown[]): string[] {
  return Array.from(
    new Set(values.filter((value): value is string => typeof value === "string" && isValidDateLabel(value))),
  ).sort((a, b) => a.localeCompare(b));
}

/** Parse Eastmoney's `date,open,...` kline rows. */
export function parseEastmoneyTradingDays(payload: unknown): string[] {
  const klines = (payload as { data?: { klines?: unknown } | null } | null)?.data?.klines;
  if (!Array.isArray(klines)) return [];
  return uniqueValidDates(
    klines.map((line) => (typeof line === "string" ? line.split(",")[0] : "")),
  );
}

/** Parse Tencent's `data.sh000001.day` rows. */
export function parseTencentTradingDays(payload: unknown): string[] {
  const data = (payload as { data?: Record<string, unknown> | null } | null)?.data;
  const indexData = data?.sh000001 as { day?: unknown } | undefined;
  if (!Array.isArray(indexData?.day)) return [];
  return uniqueValidDates(
    indexData.day.map((row) => (Array.isArray(row) ? row[0] : null)),
  );
}

/**
 * Parse the official service's trading days.
 *
 * The envelope is `{code, message, request_id, data}` and the business code
 * decides the outcome: HTTP 200 with `code != 0` is a failure, not a
 * calendar. The days come as `yyyyMMdd` in the Asia/Shanghai timezone.
 */
export function parseHithinkTradingDays(payload: unknown): string[] {
  const envelope = payload as {
    code?: unknown;
    data?: { item?: unknown } | null;
  } | null;
  if (!envelope || envelope.code !== 0) return [];
  const items = envelope.data?.item;
  if (!Array.isArray(items)) return [];
  return uniqueValidDates(
    items.map((item) => {
      const raw = (item as { date?: unknown } | null)?.date;
      if (typeof raw !== "string") return "";
      const compact = raw.replace(/[^0-9]/g, "");
      if (compact.length !== 8) return "";
      return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
    }),
  );
}

/** Parse Sina's array of `{ day: "YYYY-MM-DD" }` rows. */
export function parseSinaTradingDays(payload: unknown): string[] {
  if (!Array.isArray(payload)) return [];
  return uniqueValidDates(
    payload.map((row) => (row && typeof row === "object" ? (row as { day?: unknown }).day : null)),
  );
}

const PARSERS: Record<CalendarProvider["name"], (payload: unknown) => string[]> = {
  eastmoney: parseEastmoneyTradingDays,
  tencent: parseTencentTradingDays,
  sina: parseSinaTradingDays,
  hithink: parseHithinkTradingDays,
};

/** Parse one provider payload with the parser that matches its shape. */
export function parseCalendarPayload(
  provider: CalendarProvider["name"],
  payload: unknown,
): string[] {
  return PARSERS[provider](payload);
}

async function fetchProvider(provider: CalendarProvider): Promise<string[]> {
  const response = await fetch(provider.url, {
    headers: provider.headers,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`calendar_provider_http_${response.status}`);
  const payload: unknown = await response.json();
  return PARSERS[provider.name](payload);
}

function firstNonEmptyCalendar(promises: Promise<string[]>[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    let pending = promises.length;
    let settled = false;
    if (pending === 0) {
      resolve([]);
      return;
    }
    for (const promise of promises) {
      promise.then(
        (days) => {
          pending -= 1;
          if (!settled && days.length > 0) {
            settled = true;
            resolve(days);
          } else if (!settled && pending === 0) {
            settled = true;
            resolve([]);
          }
        },
        (error) => {
          pending -= 1;
          if (!settled && pending === 0) {
            settled = true;
            reject(error);
          }
        },
      );
    }
  });
}

/**
 * Return real trading dates, trying independent public quote sources.
 * An empty array means no source produced a valid calendar.
 */
export async function fetchRecentTradingDays(): Promise<string[]> {
  const days = await cachedJson(
    calendarCacheKey(),
    CALENDAR_TTL_SECONDS,
    async () => {
      try {
        // The official Tonghuashun calendar is authoritative and includes the
        // current trading day; the scraped public index klines lag a day
        // behind. Try the official source first so a slow-but-correct answer
        // is never beaten by a fast-but-stale one, then fall back to racing
        // the public sources on an outage.
        const official = hithinkCalendarProvider();
        if (official) {
          const officialDays = await fetchProvider(official).catch(() => []);
          if (officialDays.length > 0) return officialDays;
        }
        return await firstNonEmptyCalendar(CALENDAR_PROVIDERS.map(fetchProvider));
      } catch {
        return cachedJson(
          CALENDAR_FAILURE_CACHE_KEY,
          CALENDAR_FAILURE_TTL_SECONDS,
          async () => [],
        );
      }
    },
  );

  if (days.length === 0) {
    // Do not let a provider outage occupy the one-hour success cache.
    await deleteCache([calendarCacheKey()]);
  }
  return days;
}

/** Strict YYYY-MM-DD validation, including impossible dates such as 2026-02-30. */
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

/** Weekend dates are safely rejected even when the external calendar is down. */
export function isWeekendDate(value: string): boolean {
  if (!isValidDateLabel(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const weekday = WEEKDAY.format(new Date(Date.UTC(year, month - 1, day)));
  return weekday === "Sat" || weekday === "Sun";
}

/** A date is a trading date only when a reliable calendar explicitly contains it. */
export function isTradingDate(value: string, tradingDays: string[]): boolean {
  if (!isValidDateLabel(value)) return false;
  return tradingDays.includes(value);
}

/**
 * Intersect archived dates with the calendar when it is available.
 *
 * If every quote source is down, retain already archived non-weekend dates.
 * That is the safe fallback: it preserves real historical data without
 * inventing a weekday/holiday as a new trading day.
 */
export function filterTradingDates(
  archivedDates: string[],
  tradingDays: string[],
): string[] {
  const uniqueArchived = Array.from(new Set(archivedDates)).filter(isValidDateLabel);
  const allowed =
    tradingDays.length > 0
      ? new Set(tradingDays.filter(isValidDateLabel))
      : null;
  return uniqueArchived
    .filter((date) => (allowed ? allowed.has(date) : !isWeekendDate(date)))
    .sort((a, b) => b.localeCompare(a));
}

export type TradingDateCheck =
  | { status: "none"; date: null }
  | { status: "valid"; date: string }
  | { status: "invalid" | "non_trading" | "unavailable"; date: null };

/**
 * Parse a lookback date with an explicit distinction between:
 *   - malformed input;
 *   - a date known not to be a trading day;
 *   - a date whose calendar cannot be checked.
 *
 * The caller may recover `unavailable` only from an existing archive.
 */
export function checkTradingDate(
  value: string | null | undefined,
  tradingDays: string[],
): TradingDateCheck {
  const normalized = value?.trim() ?? "";
  if (!normalized) return { status: "none", date: null };
  if (!isValidDateLabel(normalized)) return { status: "invalid", date: null };
  if (tradingDays.length === 0) return { status: "unavailable", date: null };
  if (!isTradingDate(normalized, tradingDays)) {
    return { status: "non_trading", date: null };
  }
  return { status: "valid", date: normalized };
}

/**
 * Resolve a requested lookback date without turning an upstream outage into a
 * blank historical product.
 *
 * - Reliable calendar: the date must be an actual trading date.
 * - Calendar unavailable: an archived, non-weekend date may be read.
 * - Calendar unavailable and no archive: `unavailable` remains explicit so
 *   callers can report "not archived" instead of a false non-trading verdict.
 */
export async function resolveTradingDate(
  value: string | null | undefined,
  tradingDays: string[],
  hasArchive: (date: string) => Promise<boolean>,
): Promise<TradingDateCheck> {
  const check = checkTradingDate(value, tradingDays);
  if (check.status !== "unavailable") return check;

  const date = value?.trim() ?? "";
  if (!isValidDateLabel(date) || isWeekendDate(date)) {
    return { status: "non_trading", date: null };
  }
  return (await hasArchive(date))
    ? { status: "valid", date }
    : { status: "unavailable", date: null };
}

/** The UTC instant corresponding to 15:00 Beijing time on a date. */
export function beijingCloseUtcFor(day: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  // 15:00 Beijing = 07:00 UTC
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 7, 0, 0));
}

/**
 * The most recent trading day whose 15:00 close has passed.
 * Returns null when the calendar is unavailable; callers must not guess today.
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

/**
 * Force the day-scoped calendar to be re-read now. The daily rollover cron
 * calls this at the start of every day so the first consumer of the new day
 * always sees a calendar that includes it, instead of inheriting yesterday's
 * cached answer.
 */
export async function refreshTradingCalendarForToday(): Promise<{
  day: string;
  count: number;
  includesToday: boolean;
}> {
  const day = beijingDayLabelForKey();
  await deleteCache([calendarCacheKey(), CALENDAR_FAILURE_CACHE_KEY]);
  const days = await fetchRecentTradingDays();
  return { day, count: days.length, includesToday: days.includes(day) };
}
