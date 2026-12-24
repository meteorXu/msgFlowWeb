/**
 * Market-data access for the paper-trading desk.
 *
 * Tencent and Sina provide the longest unauthenticated one-minute coverage;
 * EastMoney remains an independent final fallback.
 */

import { hithinkEnabled, hithinkGetDetailed } from '@/lib/hithink-finance';
import { logInfo, logWarn } from '@/lib/server-log';

const EM_KLINE_URL = 'https://push2his.eastmoney.com/api/qt/stock/kline/get';
const TENCENT_KLINE_URL = 'https://ifzq.gtimg.cn/appstock/app';
const SINA_KLINE_URL = 'https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketData.getKLineData';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const PROVIDER_FAILURE_THRESHOLD = 2;
const PROVIDER_BLOCK_MS = 15_000;

export type QuoteSource = 'hithink' | 'eastmoney' | 'tencent' | 'sina';

export const BAR_MINUTES = 1;

export interface MinuteBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  ohlcComplete: boolean;
  /** Provider that actually supplied this bar, not the preferred provider. */
  quoteSource?: QuoteSource;
  /** Resolved K-line interval. Paper execution currently requires 1. */
  barIntervalMinutes?: number;
}

export interface DailyBar {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export class QuoteSourceUnavailableError extends Error {
  readonly source: string;

  constructor(source: string, message: string) {
    super(source + ' ' + message);
    this.name = 'QuoteSourceUnavailableError';
    this.source = source;
  }
}

export function isQuoteSourceUnavailableError(
  error: unknown,
): error is QuoteSourceUnavailableError {
  return error instanceof QuoteSourceUnavailableError;
}

interface ProviderCircuitState {
  consecutiveFailures: number;
  blockedUntil: number;
  probeInFlight: boolean;
}

const providerCircuits = new Map<QuoteSource, ProviderCircuitState>();

function providerCircuit(source: QuoteSource): ProviderCircuitState {
  let state = providerCircuits.get(source);
  if (!state) {
    state = { consecutiveFailures: 0, blockedUntil: 0, probeInFlight: false };
    providerCircuits.set(source, state);
  }
  return state;
}

function assertProviderAvailable(source: QuoteSource): void {
  const state = providerCircuit(source);
  const now = Date.now();
  if (state.blockedUntil > now) {
    throw new QuoteSourceUnavailableError(source, 'circuit_open');
  }
  if (state.blockedUntil > 0) {
    // The cooldown elapsed. Allow exactly one half-open probe through; every
    // other caller continues on the remaining providers until the probe proves
    // the source is healthy again.
    if (state.probeInFlight) {
      throw new QuoteSourceUnavailableError(source, 'circuit_open');
    }
    state.probeInFlight = true;
  }
}

function markProviderSuccess(source: QuoteSource): void {
  const state = providerCircuits.get(source);
  if (!state) return;
  const wasBlocked = state.blockedUntil > 0 || state.probeInFlight;
  state.consecutiveFailures = 0;
  state.blockedUntil = 0;
  state.probeInFlight = false;
  if (wasBlocked) {
    logInfo('paper-market', 'quote_source_circuit_recovered', { source });
  }
}

function markProviderFailure(source: QuoteSource, error: unknown): void {
  const state = providerCircuit(source);
  const now = Date.now();
  const wasOpen = state.blockedUntil > now;
  state.consecutiveFailures += 1;
  const shouldOpen =
    state.probeInFlight || state.consecutiveFailures >= PROVIDER_FAILURE_THRESHOLD;
  state.probeInFlight = false;
  if (shouldOpen) {
    state.blockedUntil = now + PROVIDER_BLOCK_MS;
    if (!wasOpen) {
      logWarn('paper-market', 'quote_source_circuit_open', {
        source,
        consecutiveFailures: state.consecutiveFailures,
        cooldownMs: PROVIDER_BLOCK_MS,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

function providerFailure(source: QuoteSource, error: unknown): QuoteSourceUnavailableError {
  markProviderFailure(source, error);
  return new QuoteSourceUnavailableError(
    source,
    error instanceof Error ? error.message : String(error),
  );
}

export function __resetQuoteSourceCircuitForTests(): void {
  providerCircuits.clear();
}

/**
 * A transport-wide failure means the provider (not one symbol) is unhealthy
 * and may open the short circuit. Per-symbol HTTP 4xx and parser failures must
 * only fail over to the next provider.
 */
class ProviderWideFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderWideFailure';
  }
}

function isProviderWideFailure(error: unknown): boolean {
  return error instanceof ProviderWideFailure;
}

async function fetchJson(url: string, referer: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { 'User-Agent': UA, Referer: referer },
        cache: 'no-store',
        signal: controller.signal,
      });
    } catch (error) {
      throw new ProviderWideFailure(
        error instanceof Error ? error.message : String(error),
      );
    }
    if (!response.ok) {
      const message = 'HTTP ' + response.status;
      if (
        response.status === 401 ||
        response.status === 403 ||
        response.status === 429 ||
        response.status >= 500
      ) {
        throw new ProviderWideFailure(message);
      }
      throw new Error(message);
    }
    try {
      return await response.json();
    } catch (error) {
      throw new ProviderWideFailure(
        'invalid JSON: ' + (error instanceof Error ? error.message : String(error)),
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{8}$/.test(trimmed)) {
    return trimmed.slice(0, 4) + '-' + trimmed.slice(4, 6) + '-' + trimmed.slice(6, 8);
  }
  return trimmed.slice(0, 10);
}

function normalizeTencentMinuteTime(value: string): string {
  const trimmed = value.trim();
  if (/^\d{12}$/.test(trimmed)) {
    return (
      trimmed.slice(0, 4) + '-' + trimmed.slice(4, 6) + '-' + trimmed.slice(6, 8) +
      ' ' + trimmed.slice(8, 10) + ':' + trimmed.slice(10, 12)
    );
  }
  return trimmed.slice(0, 16).replace('T', ' ');
}

function marketPrefix(code: string): 'bj' | 'sh' | 'sz' {
  if (/^(4|8|920)/.test(code)) return 'bj';
  if (/^(5|6)/.test(code)) return 'sh';
  return 'sz';
}

export function toEastmoneySecid(code: string): string {
  const normalized = code.trim();
  return /^(5|6)/.test(normalized) ? '1.' + normalized : '0.' + normalized;
}

function tencentSymbol(code: string): string {
  const normalized = code.trim();
  return marketPrefix(normalized) + normalized;
}

function sinaSymbol(code: string): string {
  return tencentSymbol(code);
}

export function parseEastmoneyRows(payload: unknown): DailyBar[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  const klines = data?.klines;
  if (!Array.isArray(klines)) throw new Error('missing data.klines');
  const rows: DailyBar[] = [];
  for (const entry of klines) {
    if (typeof entry !== 'string') continue;
    const parts = entry.split(',');
    const open = num(parts[1]);
    const close = num(parts[2]);
    const high = num(parts[3]);
    const low = num(parts[4]);
    const volume = num(parts[5]) ?? 0;
    if (open == null || close == null || high == null || low == null) continue;
    if (open <= 0 || close <= 0 || high <= 0 || low <= 0) continue;
    rows.push({
      time: (parts[0] ?? '').trim().slice(0, 16),
      open,
      close,
      high,
      low,
      volume,
    });
  }
  if (klines.length > 0 && rows.length === 0) throw new Error('malformed kline rows');
  return rows;
}

export function parseTencentMinuteRows(payload: unknown): MinuteBar[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  if (!data) throw new Error('missing data');
  const symbolNode = asRecord(
    Object.values(data).find((value) => asRecord(value)?.m1 != null),
  );
  if (!symbolNode || !Array.isArray(symbolNode.m1)) throw new Error('missing m1 rows');
  const rows: MinuteBar[] = [];
  for (const raw of symbolNode.m1) {
    const row = asRecord(raw)?.value ?? raw;
    if (!Array.isArray(row)) continue;
    const time = typeof row[0] === 'string' ? normalizeTencentMinuteTime(row[0]) : '';
    const open = num(row[1]);
    const close = num(row[2]);
    const high = num(row[3]);
    const low = num(row[4]);
    const volume = num(row[5]) ?? 0;
    if (!time || open == null || close == null || high == null || low == null) continue;
    if (open <= 0 || close <= 0 || high <= 0 || low <= 0) continue;
    rows.push({ time, open, high, low, close, volume, ohlcComplete: true });
  }
  if (symbolNode.m1.length > 0 && rows.length === 0) {
    throw new Error('malformed m1 rows');
  }
  return rows;
}

export function parseTencentDailyRows(payload: unknown): DailyBar[] {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  if (!data) throw new Error('missing data');
  const symbolNode = asRecord(
    Object.values(data).find((value) => {
      const node = asRecord(value);
      return node != null && (Array.isArray(node.day) || Array.isArray(node.qfqday));
    }),
  );
  if (!symbolNode) throw new Error('missing day rows');
  const raw =
    Array.isArray(symbolNode.qfqday) && symbolNode.qfqday.length > 0
      ? symbolNode.qfqday
      : symbolNode.day;
  if (!Array.isArray(raw)) throw new Error('missing day rows');
  const rows: DailyBar[] = [];
  for (const value of raw) {
    const row = asRecord(value)?.value ?? value;
    if (!Array.isArray(row)) continue;
    const time = typeof row[0] === 'string' ? normalizeDate(row[0]) : '';
    const open = num(row[1]);
    const close = num(row[2]);
    const high = num(row[3]);
    const low = num(row[4]);
    const volume = num(row[5]) ?? 0;
    if (!time || open == null || close == null || high == null || low == null) continue;
    if (open <= 0 || close <= 0 || high <= 0 || low <= 0) continue;
    rows.push({ time, open, close, high, low, volume });
  }
  if (raw.length > 0 && rows.length === 0) throw new Error('malformed day rows');
  return rows;
}

export function parseSinaKlineRows(payload: unknown): MinuteBar[] {
  if (!Array.isArray(payload)) throw new Error('missing kline rows');
  const rows: MinuteBar[] = [];
  for (const value of payload) {
    const row = asRecord(value);
    if (!row) continue;
    const time = typeof row.day === 'string' ? row.day.slice(0, 16).replace('T', ' ') : '';
    const open = num(row.open);
    const close = num(row.close);
    const high = num(row.high);
    const low = num(row.low);
    const volume = num(row.volume) ?? 0;
    if (!time || open == null || close == null || high == null || low == null) continue;
    if (open <= 0 || close <= 0 || high <= 0 || low <= 0) continue;
    rows.push({ time, open, high, low, close, volume, ohlcComplete: true });
  }
  if (payload.length > 0 && rows.length === 0) throw new Error('malformed kline rows');
  return rows;
}

interface QuoteLoader<T> {
  source: QuoteSource;
  load: () => Promise<T[]>;
}

/**
 * A valid empty response is different from an unavailable provider. Keep trying
 * after an empty response, but fail the whole lookup if any provider errored
 * and no later provider supplied usable data.
 */
async function loadFirstAvailable<T>(
  kind: string,
  loaders: readonly QuoteLoader<T>[],
): Promise<T[]> {
  const failures: string[] = [];
  let sawValidEmpty = false;
  let sawFailure = false;
  for (const entry of loaders) {
    try {
      assertProviderAvailable(entry.source);
      const rows = await entry.load();
      markProviderSuccess(entry.source);
      if (rows.length > 0) return rows;
      sawValidEmpty = true;
    } catch (error) {
      sawFailure = true;
      // Only a provider-wide outage (network/timeout, auth/rate limit/5xx,
      // invalid JSON) counts toward the circuit. A symbol-specific business
      // error or malformed payload falls through to the next source and shows
      // the provider itself is reachable.
      if (isProviderWideFailure(error)) {
        const failure = providerFailure(entry.source, error);
        failures.push(entry.source + ': ' + failure.message);
        continue;
      }
      if (!isQuoteSourceUnavailableError(error)) {
        markProviderSuccess(entry.source);
      }
      const failure = isQuoteSourceUnavailableError(error)
        ? error
        : new QuoteSourceUnavailableError(
            entry.source,
            error instanceof Error ? error.message : String(error),
          );
      failures.push(entry.source + ': ' + failure.message);
    }
  }
  if (!sawFailure && sawValidEmpty) return [];
  throw new QuoteSourceUnavailableError(
    'all',
    kind + ' unavailable' + (failures.length > 0 ? ': ' + failures.join('; ') : ''),
  );
}

function shiftDateLabel(label: string, days: number): string {
  const date = new Date(normalizeDate(label) + 'T00:00:00.000Z');
  return new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

function inDateRange(time: string, startDate: string, endDate: string): boolean {
  const day = normalizeDate(time);
  return day >= normalizeDate(startDate) && day <= normalizeDate(endDate);
}

async function loadEastmoneyMinute(
  code: string,
  startDate: string,
  endDate: string,
): Promise<MinuteBar[]> {
  const secid = toEastmoneySecid(code);
  const url =
    EM_KLINE_URL + '?secid=' + secid +
    '&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57' +
    '&klt=1&fqt=0&beg=' + startDate.replace(/-/g, '') +
    '&end=' + endDate.replace(/-/g, '') + '&lmt=8000';
  const payload = await fetchJson(url, 'https://quote.eastmoney.com/');
  return parseEastmoneyRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate))
    .map((row) => ({
      ...row,
      time: row.time.slice(0, 16),
      ohlcComplete: true,
      quoteSource: 'eastmoney' as const,
      barIntervalMinutes: BAR_MINUTES,
    }));
}

async function loadTencentMinute(
  code: string,
  startDate: string,
  endDate: string,
): Promise<MinuteBar[]> {
  const symbol = tencentSymbol(code);
  const url = TENCENT_KLINE_URL + '/kline/mkline?param=' + symbol + ',m1,,800';
  const payload = await fetchJson(url, 'https://gu.qq.com/');
  return parseTencentMinuteRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate))
    .map((row) => ({
      ...row,
      quoteSource: 'tencent' as const,
      barIntervalMinutes: BAR_MINUTES,
    }));
}

async function loadSinaMinute(
  code: string,
  startDate: string,
  endDate: string,
): Promise<MinuteBar[]> {
  const url =
    SINA_KLINE_URL + '?symbol=' + sinaSymbol(code) +
    '&scale=1&ma=5&datalen=1970';
  const payload = await fetchJson(url, 'https://finance.sina.com.cn/');
  return parseSinaKlineRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate))
    .map((row) => ({
      ...row,
      quoteSource: 'sina' as const,
      barIntervalMinutes: BAR_MINUTES,
    }));
}

async function loadEastmoneyDaily(
  code: string,
  startDate: string,
  endDate: string,
): Promise<DailyBar[]> {
  const secid = toEastmoneySecid(code);
  const url =
    EM_KLINE_URL + '?secid=' + secid +
    '&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57' +
    '&klt=101&fqt=0&beg=' + startDate.replace(/-/g, '') +
    '&end=' + endDate.replace(/-/g, '') + '&lmt=8000';
  const payload = await fetchJson(url, 'https://quote.eastmoney.com/');
  return parseEastmoneyRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate))
    .map((row) => ({ ...row, time: normalizeDate(row.time) }));
}

async function loadTencentDaily(
  code: string,
  startDate: string,
  endDate: string,
): Promise<DailyBar[]> {
  const symbol = tencentSymbol(code);
  const url =
    TENCENT_KLINE_URL + '/fqkline/get?param=' + symbol + ',day,' +
    normalizeDate(startDate) + ',' + normalizeDate(endDate) + ',800,bfq';
  const payload = await fetchJson(url, 'https://gu.qq.com/');
  return parseTencentDailyRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate));
}

async function loadSinaDaily(
  code: string,
  startDate: string,
  endDate: string,
): Promise<DailyBar[]> {
  const url =
    SINA_KLINE_URL + '?symbol=' + sinaSymbol(code) +
    '&scale=240&ma=5&datalen=1023';
  const payload = await fetchJson(url, 'https://finance.sina.com.cn/');
  return parseSinaKlineRows(payload)
    .filter((row) => inDateRange(row.time, startDate, endDate))
    .map((row) => ({ ...row, time: normalizeDate(row.time) }));
}

function buildThsCode(code: string): string {
  const normalized = code.trim();
  if (/^(5|6)/.test(normalized)) return normalized + '.SH';
  if (/^(4|8|920)/.test(normalized)) return normalized + '.BJ';
  return normalized + '.SZ';
}

/**
 * The official Tonghuashun daily K line. The K-line date is the Shanghai
 * calendar day, encoded as a UTC midnight in `date_ms`, so the day label is
 * read at +8h. The prices are unadjusted (`adjust=none`) so the daily series
 * and the one-minute fills are the same money.
 */
export function parseHithinkDailyRows(payload: unknown): DailyBar[] {
  const root = asRecord(payload);
  const items = root?.item;
  if (!Array.isArray(items)) throw new Error('missing data.item');
  const rows: DailyBar[] = [];
  for (const entry of items) {
    const row = asRecord(entry);
    if (!row) continue;
    const dateMs = num(row.date_ms);
    if (dateMs == null) continue;
    const time = new Date(dateMs + 8 * 3_600_000).toISOString().slice(0, 10);
    const open = num(row.open_price);
    const close = num(row.close_price);
    const high = num(row.high_price);
    const low = num(row.low_price);
    const volume = num(row.volume) ?? 0;
    if (open == null || close == null || high == null || low == null) continue;
    if (open <= 0 || close <= 0 || high <= 0 || low <= 0) continue;
    rows.push({ time, open, close, high, low, volume });
  }
  return rows;
}

async function loadHithinkDaily(
  code: string,
  startDate: string,
  endDate: string,
): Promise<DailyBar[]> {
  const startMs = Date.parse(normalizeDate(startDate) + 'T00:00:00.000Z');
  const endMs = Date.parse(normalizeDate(endDate) + 'T00:00:00.000Z') + 86_400_000;
  const result = await hithinkGetDetailed<{ item?: unknown }>(
    '/api/a-share/prices/historical',
    {
      thscode: buildThsCode(code),
      interval: '1d',
      start: startMs,
      end: endMs,
      adjust: 'none',
    },
  );
  if (!result.ok) {
    if (result.error.providerWide) throw new ProviderWideFailure(result.error.message);
    throw new Error(result.error.message);
  }
  if (result.data == null) throw new Error('hithink empty');
  return parseHithinkDailyRows(result.data).filter((row) =>
    inDateRange(row.time, startDate, endDate),
  );
}

export async function fetchDailyBars(
  code: string,
  startDate: string,
  endDate: string,
): Promise<DailyBar[]> {
  const scraped: QuoteLoader<DailyBar>[] = [
    { source: 'eastmoney', load: () => loadEastmoneyDaily(code, startDate, endDate) },
    { source: 'tencent', load: () => loadTencentDaily(code, startDate, endDate) },
    { source: 'sina', load: () => loadSinaDaily(code, startDate, endDate) },
  ];
  if (hithinkEnabled()) {
    // The official service is the primary daily source when its key is set;
    // the scraped providers stay as the fallback so a service outage or a
    // missing key never blanks the desk.
    return loadFirstAvailable('daily bars', [
      { source: 'hithink', load: () => loadHithinkDaily(code, startDate, endDate) },
      ...scraped,
    ]);
  }
  return loadFirstAvailable('daily bars', scraped);
}

/**
 * A provider response can be non-empty and still miss the requested start
 * date. Tencent currently retains only the most recent ~800 minute bars,
 * which is enough for live trading but not for a 2026-12-15 historical
 * replay. Treat that partial window as unusable for the requested range so
 * the next provider (Sina retains 1,970 bars) is tried instead of accepting
 * bars that cannot price the signal.
 */
function coversRequestedStart(
  rows: readonly MinuteBar[],
  startDate: string,
): boolean {
  if (rows.length === 0) return false;
  const requested = normalizeDate(startDate);
  // Providers are not guaranteed to return chronological rows. Use the true
  // earliest bar so an unsorted partial response cannot masquerade as full
  // coverage.
  let earliest = '';
  for (const row of rows) {
    if (!row.time) continue;
    if (!earliest || row.time < earliest) earliest = row.time;
  }
  if (!earliest) return false;
  const firstDay = earliest.slice(0, 10);
  if (firstDay < requested) return true;
  if (firstDay > requested) return false;
  // Tencent retains only the most recent ~800 bars. When the requested day is
  // the first day in that rolling window, the response may start at 13:44 and
  // still look like it "covers" the date by day alone. Require the requested
  // day to start at the market open (09:31 is the first complete 1-minute bar)
  // before accepting it; otherwise fall through to Sina's longer history.
  const firstMinute = earliest.slice(11, 16);
  return firstMinute <= '09:31';
}

async function loadFirstMinuteWithCoverage(
  loaders: readonly QuoteLoader<MinuteBar>[],
  startDate: string,
): Promise<MinuteBar[]> {
  const failures: string[] = [];
  let sawEmpty = false;
  let sawFailure = false;
  for (const entry of loaders) {
    try {
      assertProviderAvailable(entry.source);
      const rows = await entry.load();
      markProviderSuccess(entry.source);
      if (rows.length === 0) {
        sawEmpty = true;
        continue;
      }
      if (coversRequestedStart(rows, startDate)) return rows;
      // A valid response that does not cover the requested range is a
      // provider-capability gap, not an outage. It still proves the provider
      // is reachable, so the half-open probe closes successfully.
      sawEmpty = true;
    } catch (error) {
      sawFailure = true;
      if (isProviderWideFailure(error)) {
        const failure = providerFailure(entry.source, error);
        failures.push(entry.source + ': ' + failure.message);
        continue;
      }
      if (!isQuoteSourceUnavailableError(error)) {
        markProviderSuccess(entry.source);
      }
      const failure = isQuoteSourceUnavailableError(error)
        ? error
        : new QuoteSourceUnavailableError(
            entry.source,
            error instanceof Error ? error.message : String(error),
          );
      failures.push(entry.source + ': ' + failure.message);
    }
  }
  if (!sawFailure && sawEmpty) return [];
  throw new QuoteSourceUnavailableError(
    'all',
    'one-minute bars unavailable' +
      (failures.length > 0 ? ': ' + failures.join('; ') : ''),
  );
}

export async function fetchOneMinuteBars(
  code: string,
  startDate: string,
  endDate: string,
): Promise<MinuteBar[]> {
  // Tencent is fastest for the live window, but its ~800-bar retention does
  // not cover a two-week historical replay. Require coverage of startDate so
  // an early partial Tencent response falls through to Sina (1,970 bars) and
  // EastMoney remains the final fallback.
  return loadFirstMinuteWithCoverage(
    [
      { source: 'tencent', load: () => loadTencentMinute(code, startDate, endDate) },
      { source: 'sina', load: () => loadSinaMinute(code, startDate, endDate) },
      { source: 'eastmoney', load: () => loadEastmoneyMinute(code, startDate, endDate) },
    ],
    startDate,
  );
}

export async function fetchLatestIntradayPrice(code: string): Promise<number | null> {
  const today = beijingDateLabel(new Date());
  const bars = await fetchOneMinuteBars(code, today, today);
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const close = bars[index]?.close;
    if (close != null && close > 0) return close;
  }
  return null;
}

export async function fetchPrevClose(code: string, beforeDate: string): Promise<number | null> {
  const endDate = normalizeDate(beforeDate);
  const bars = await fetchDailyBars(code, shiftDateLabel(endDate, -20), endDate);
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const row = bars[index];
    if (!row || row.time >= endDate) continue;
    if (row.close > 0) return row.close;
  }
  return null;
}

export async function fetchDailyClose(code: string, date: string): Promise<number | null> {
  const endDate = normalizeDate(date);
  const bars = await fetchDailyBars(code, shiftDateLabel(endDate, -20), endDate);
  for (let index = bars.length - 1; index >= 0; index -= 1) {
    const row = bars[index];
    if (!row || row.time > endDate) continue;
    if (row.close > 0) return row.close;
  }
  return null;
}

export function beijingMinuteLabel(at: Date): string {
  return new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace('T', ' ');
}

export function beijingDateLabel(at: Date): string {
  return new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}
