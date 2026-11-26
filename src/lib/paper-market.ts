/**
 * 模拟盘用的行情取数。
 *
 * 只用两个已验证可达的源（在服务器与本机都实取过）：
 *   东财 push2his /stock/kline, klt=5  → 5 分钟 OHLC（真实 high/low，可证明封板）
 *   东财 push2his /stock/kline, klt=101 → 复权日线（取昨收）
 *
 * 为什么不再用 trends2：它每个分钟只给一个成交价，没有 high/low。
 * 「一字板买不进」必须由整根 K 线的 low 是否贴住涨停价来证明，
 * 只有单一价格时无法区分「封死」与「盘中打开过」，只能拒单。
 *
 * 实测（2026-11-26）：klt=5 覆盖约 28 个交易日（end 参数生效），
 * klt=1 只返回当日 240 根并忽略 end。模拟盘评分窗口是近 30 天，
 * 所以 5 分钟线正好可用；更早的分钟级数据不可得。
 *
 * 不走 push2.eastmoney.com —— 它在生产服务器上 502。
 */

const EM_KLINE_URL = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

/** 5 分钟线的默认粒度。成交价取信号之后第一根 5 分钟线的开盘价。 */
export const BAR_MINUTES = 5;

export interface MinuteBar {
  /** "YYYY-MM-DD HH:mm"（北京时间） */
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /**
   * Whether high/low are measured. 5 分钟 K 线自带 high/low，所以为 true；
   * 若某天源退化只给单一价格，这里会标 false，上层按不可证拒单。
   */
  ohlcComplete: boolean;
}

/** 600519 → 1.600519；000001/300308 → 0.xxxxxx。北交所与沪市 68x 走 1。 */
export function toEastmoneySecid(code: string): string {
  const normalized = code.trim();
  if (/^(6|5|9|68)/.test(normalized)) return `1.${normalized}`;
  return `0.${normalized}`;
}

async function fetchJson(url: string, timeoutMs = 12_000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function num(value: unknown): number | null {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

interface KlineRow {
  time: string;
  open: number;
  close: number;
  high: number;
  low: number;
  volume: number;
}

/** kline 的字段顺序：时间, 开, 收, 高, 低, 量, 额 */
function parseKlineRows(raw: unknown): KlineRow[] {
  if (!Array.isArray(raw)) return [];
  const rows: KlineRow[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const parts = entry.split(",");
    const open = num(parts[1]);
    const close = num(parts[2]);
    const high = num(parts[3]);
    const low = num(parts[4]);
    const volume = num(parts[5]) ?? 0;
    if (open === null || close === null || high === null || low === null) continue;
    if (open <= 0 || high <= 0 || low <= 0) continue;
    rows.push({ time: (parts[0] ?? "").trim(), open, close, high, low, volume });
  }
  return rows;
}

/**
 * 取某只股票在指定区间内的 5 分钟 K 线（含真实 high/low）。
 *
 * 参数用「日期区间」而不是单日，因为模拟盘一条信号可能跨越整天：
 * 信号在 14:55 到达时，下一根 K 线要到次日 09:35 才出现。
 */
export async function fetchFiveMinuteBars(
  code: string,
  startDate: string,
  endDate: string,
): Promise<MinuteBar[]> {
  const secid = toEastmoneySecid(code);
  const url =
    `${EM_KLINE_URL}?secid=${secid}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57` +
    `&klt=5&fqt=0&beg=${startDate.replace(/-/g, "")}&end=${endDate.replace(/-/g, "")}&lmt=8000`;
  const payload = (await fetchJson(url)) as { data?: { klines?: unknown } } | null;
  return parseKlineRows(payload?.data?.klines).map((row) => ({
    time: row.time.slice(0, 16),
    open: row.open,
    high: row.high,
    low: row.low,
    close: row.close,
    volume: row.volume,
    ohlcComplete: true,
  }));
}

/** 兼容旧调用：取某一天的 5 分钟线。 */
export async function fetchMinuteBars(code: string, tradingDate: string): Promise<MinuteBar[]> {
  return fetchFiveMinuteBars(code, tradingDate, tradingDate);
}

/** 取当日 1 分钟线的成交价序列，只用于「抓取时刻的最新价」这一类点位展示。 */
export async function fetchLatestIntradayPrice(code: string): Promise<number | null> {
  const secid = toEastmoneySecid(code);
  const url =
    `${EM_KLINE_URL}?secid=${secid}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57` +
    `&klt=1&fqt=0&end=20500101&lmt=300`;
  const payload = (await fetchJson(url)) as { data?: { klines?: unknown } } | null;
  const rows = parseKlineRows(payload?.data?.klines);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const close = rows[i]!.close;
    if (close > 0) return close;
  }
  return null;
}

/**
 * 取指定日期之前最近一根日线的收盘价（当「昨收」）。
 * 复权口径与 5 分钟线一致（fqt=0，不复权）；只把它当涨跌停基准，
 * 不参与成交价计算。实取核对过 fqt=0/1 在此口径下一致。
 */
export async function fetchPrevClose(code: string, beforeDate: string): Promise<number | null> {
  const secid = toEastmoneySecid(code);
  const url =
    `${EM_KLINE_URL}?secid=${secid}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57` +
    `&klt=101&fqt=0&end=${beforeDate.replace(/-/g, "")}&lmt=3`;
  const payload = (await fetchJson(url)) as { data?: { klines?: unknown } } | null;
  const rows = parseKlineRows(payload?.data?.klines);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i]!.time.slice(0, 10) === beforeDate) continue;
    const close = rows[i]!.close;
    if (close > 0) return close;
  }
  return null;
}

/** 北京时间 "YYYY-MM-DD HH:mm"，用于从分钟线里挑「信号之后第一根」。 */
export function beijingMinuteLabel(at: Date): string {
  return new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

export function beijingDateLabel(at: Date): string {
  return new Date(at.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * 取指定日期（或之前最近一个交易日）的日线收盘价。
 *
 * 两个用途，都不涉及「挑分钟线」：
 *   - 信号早于 5 分钟线覆盖窗口（约 28 个交易日）时，退化为按当日收盘价成交；
 *   - 每日净值需要一个收盘估值价。
 * 日线 klt=101 能回溯多年，是唯一覆盖 90 天回填的源。
 */
export async function fetchDailyClose(code: string, date: string): Promise<number | null> {
  const secid = toEastmoneySecid(code);
  const url =
    `${EM_KLINE_URL}?secid=${secid}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57` +
    `&klt=101&fqt=0&end=${date.replace(/-/g, "")}&lmt=5`;
  const payload = (await fetchJson(url)) as { data?: { klines?: unknown } } | null;
  const rows = parseKlineRows(payload?.data?.klines);
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i]!.time.slice(0, 10) > date) continue;
    const close = rows[i]!.close;
    if (close > 0) return close;
  }
  return null;
}
