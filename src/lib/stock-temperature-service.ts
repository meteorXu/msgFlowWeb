import { prisma } from "@/lib/db";
import { beijingDateKey, isLegacySnapshot, parseStored } from "@/lib/stock-temperature-cache";
import { classifyBuckets } from "@/lib/stock-temperature-model";
import type { PreviousLimitUpStock, SinaStock } from "@/lib/stock-temperature-types";

export const STOCK_TEMPERATURE_SETTING_KEY = "stock_temperature";
export const STOCK_TEMPERATURE_STALE_THRESHOLD_MS = 5 * 60 * 1000;
export const STOCK_TEMPERATURE_FETCH_DEDUP_MS = 30 * 1000;
export const SINA_PAGE_SIZE = 100;
export const SINA_PAGES_ESTIMATE = 60;
export const SINA_PAGE_RETRIES = 3;
export const SINA_MIN_STOCKS = 4500;
export const SINA_BASE_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";

type StockTemperatureStats = ReturnType<typeof classifyBuckets>;

export type StockTemperatureSnapshot = {
  upCount: number;
  downCount: number;
  flatCount: number;
  temperature: number;
  changePercent: number;
  source: string;
  limitUp: number;
  limitUpNonST: number;
  limitDown: number;
  limitDownNonST: number;
  marketMedian: number | null;
  averageChangePercent: number | null;
  strongUpCount: number;
  strongDownCount: number;
  shortTermScore: number | null;
  touchedLimitUp: number;
  failedLimitUp: number;
  sealRate: number | null;
  failRate: number | null;
  previousLimitUp: StockTemperatureStats["previousLimitUp"] | null;
  limitUpStocks: unknown[];
  buckets: Record<string, unknown>;
  snapshotDate: string;
  updatedAt: string;
};

export type StockTemperatureLoadResult =
  | { kind: "cached"; stored: Record<string, unknown>; sMaxage: number; staleWhileRevalidate: number }
  | { kind: "pending" };

let lastFetchAttempt = 0;

function jitter(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function buildStockTemperatureSnapshot(
  stats: StockTemperatureStats,
  source: string,
  now: Date = new Date(),
): StockTemperatureSnapshot {
  return {
    ...stats,
    source,
    snapshotDate: beijingDateKey(now),
    updatedAt: now.toISOString(),
  };
}

/** 数值字段兜底：非数字/NaN 一律归 0，避免把 undefined 写进统计。 */
function numField(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function buildPushedStockTemperatureSnapshot(
  data: Record<string, unknown>,
  now: Date = new Date(),
): StockTemperatureSnapshot | null {
  if (typeof data.temperature !== "number") return null;

  const previousLimitUp =
    data.previousLimitUp && typeof data.previousLimitUp === "object" && !Array.isArray(data.previousLimitUp)
      ? (data.previousLimitUp as StockTemperatureStats["previousLimitUp"])
      : null;

  return {
    upCount: numField(data.upCount),
    downCount: numField(data.downCount),
    flatCount: numField(data.flatCount),
    temperature: data.temperature,
    changePercent: numField(data.changePercent),
    source: typeof data.source === "string" && data.source ? data.source : "manual",
    limitUp: numField(data.limitUp),
    limitUpNonST: numField(data.limitUpNonST),
    limitDown: numField(data.limitDown),
    limitDownNonST: numField(data.limitDownNonST),
    marketMedian: typeof data.marketMedian === "number" ? data.marketMedian : null,
    averageChangePercent: typeof data.averageChangePercent === "number" ? data.averageChangePercent : null,
    strongUpCount: numField(data.strongUpCount),
    strongDownCount: numField(data.strongDownCount),
    shortTermScore: typeof data.shortTermScore === "number" ? data.shortTermScore : null,
    touchedLimitUp: numField(data.touchedLimitUp),
    failedLimitUp: numField(data.failedLimitUp),
    sealRate: typeof data.sealRate === "number" ? data.sealRate : null,
    failRate: typeof data.failRate === "number" ? data.failRate : null,
    previousLimitUp,
    limitUpStocks: Array.isArray(data.limitUpStocks)
      ? (data.limitUpStocks as StockTemperatureStats["limitUpStocks"])
      : [],
    buckets:
      data.buckets && typeof data.buckets === "object" && !Array.isArray(data.buckets)
        ? (data.buckets as Record<string, unknown>)
        : {},
    snapshotDate: beijingDateKey(now),
    updatedAt: now.toISOString(),
  };
}

export async function fetchSinaPages(): Promise<SinaStock[]> {
  const pages = Array.from({ length: SINA_PAGES_ESTIMATE }, (_, i) => i + 1);
  await jitter(0, 200);
  const results = await Promise.all(
    pages.map((page) => fetchSinaPage(page)),
  );
  const failedPages = results.filter((result): result is null => result === null).length;
  if (failedPages > 0) {
    throw new Error(`sina_page_failed:${failedPages}`);
  }
  return results.filter((result): result is SinaStock[] => result !== null).flat();
}

async function fetchSinaPage(page: number): Promise<SinaStock[] | null> {
  const url = `${SINA_BASE_URL}?page=${page}&num=${SINA_PAGE_SIZE}&sort=symbol&asc=1&node=hs_a&_s_r_a=page`;
  let lastError = "";
  for (let attempt = 1; attempt <= SINA_PAGE_RETRIES; attempt++) {
    await jitter(0, 30);
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "Mozilla/5.0", Referer: "https://money.finance.sina.com.cn/" },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      const data = JSON.parse(text);
      if (!Array.isArray(data)) throw new Error("unexpected_payload");
      return data as SinaStock[];
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt < SINA_PAGE_RETRIES) {
        await jitter(250 * attempt, 650 * attempt);
      }
    }
  }
  console.warn(`Sina page ${page} failed after ${SINA_PAGE_RETRIES} attempts: ${lastError}`);
  return null;
}

export async function persistStockTemperatureSnapshot(
  snapshot: StockTemperatureSnapshot,
  description: string,
): Promise<void> {
  const value = JSON.stringify(snapshot);
  await prisma.systemSettings.upsert({
    where: { key: STOCK_TEMPERATURE_SETTING_KEY },
    update: { value },
    create: { key: STOCK_TEMPERATURE_SETTING_KEY, value, description },
  });
}

export async function fetchAndStoreStockTemperatureFromSina(): Promise<boolean> {
  try {
    const previous = await prisma.systemSettings.findUnique({ where: { key: STOCK_TEMPERATURE_SETTING_KEY } });
    const previousStored = previous ? parseStored(previous.value) : null;
    const previousLimitUps: PreviousLimitUpStock[] =
      previousStored?.snapshotDate && previousStored.snapshotDate !== beijingDateKey()
        ? Array.isArray(previousStored.limitUpStocks)
          ? (previousStored.limitUpStocks as PreviousLimitUpStock[])
          : []
        : [];
    const stocks = await fetchSinaPages();
    if (stocks.length < SINA_MIN_STOCKS) {
      console.warn(`Sina self-fetch returned too few stocks: ${stocks.length} < ${SINA_MIN_STOCKS}`);
      return false;
    }
    const stats = classifyBuckets(stocks, Array.isArray(previousLimitUps) ? previousLimitUps : []);
    await persistStockTemperatureSnapshot(
      buildStockTemperatureSnapshot(stats, "sina"),
      "A-share market temperature data from self-fetch",
    );
    return true;
  } catch (error) {
    console.error("Sina self-fetch failed:", error);
    return false;
  }
}

export async function loadStockTemperature(): Promise<StockTemperatureLoadResult> {
  const cached = await prisma.systemSettings.findUnique({
    where: { key: STOCK_TEMPERATURE_SETTING_KEY },
  });

  const now = Date.now();
  const stored = cached ? parseStored(cached.value) : null;
  const storedUpdatedAt =
    typeof stored?.updatedAt === "string" ? new Date(stored.updatedAt).getTime() : 0;
  const ageMs = storedUpdatedAt ? now - storedUpdatedAt : Infinity;
  const isStale = ageMs > STOCK_TEMPERATURE_STALE_THRESHOLD_MS;
  const legacySnapshot = isLegacySnapshot(stored);
  const canFetch = now - lastFetchAttempt > STOCK_TEMPERATURE_FETCH_DEDUP_MS;

  if ((isStale || legacySnapshot) && canFetch) {
    lastFetchAttempt = now;
    if (legacySnapshot) {
      const refreshed = await fetchAndStoreStockTemperatureFromSina();
      if (refreshed) {
        const next = await prisma.systemSettings.findUnique({ where: { key: STOCK_TEMPERATURE_SETTING_KEY } });
        const nextStored = next ? parseStored(next.value) : null;
        if (nextStored) {
          return { kind: "cached", stored: nextStored, sMaxage: 30, staleWhileRevalidate: 60 };
        }
      }
    }
    if (cached && stored) {
      void fetchAndStoreStockTemperatureFromSina();
      return { kind: "cached", stored, sMaxage: 30, staleWhileRevalidate: 60 };
    }
  }

  if (cached && stored) {
    return { kind: "cached", stored, sMaxage: 60, staleWhileRevalidate: 300 };
  }

  if (canFetch) {
    lastFetchAttempt = now;
    void fetchAndStoreStockTemperatureFromSina();
  }

  return { kind: "pending" };
}
