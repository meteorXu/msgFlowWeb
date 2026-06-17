import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STALE_THRESHOLD_MS = 5 * 60 * 1000;
const FETCH_DEDUP_MS = 30 * 1000;
const SINA_PAGE_SIZE = 100;
const SINA_BASE_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";
const SINA_PAGES_ESTIMATE = 60;

let lastFetchAttempt = 0;

interface SinaStock {
  symbol: string;
  code: string;
  name: string;
  trade: string;
  settlement: string;
  high: string;
  open: string;
  pricechange: number;
  changepercent: number;
}

interface PreviousLimitUpStock {
  symbol: string;
  code: string;
  name: string;
  changepercent: number;
}

interface PreviousLimitUpStats {
  count: number;
  available: boolean;
  averageChangePercent: number | null;
  redCount: number;
  greenCount: number;
  limitUpAgain: number;
}

function isTradingHours(now: Date = new Date()): boolean {
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const beijing = new Date(utc + 8 * 3_600_000);
  const day = beijing.getUTCDay();
  if (day === 0 || day === 6) return false;
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes();
  return (minutes >= 9 * 60 + 30 && minutes <= 11 * 60 + 30) ||
         (minutes >= 13 * 60 && minutes <= 15 * 60);
}

function isST(name: string): boolean {
  const normalized = name.toUpperCase();
  return normalized.includes("ST") || name.includes("退");
}

function stockCode(stock: SinaStock): string {
  return String(stock.code || stock.symbol || "").replace(/^(sh|sz|bj)/i, "");
}

function priceLimitPercent(stock: SinaStock): number {
  const code = stockCode(stock);
  const st = isST(stock.name);

  // Beijing Stock Exchange: 30cm.
  if (/^(43|83|87|92)/.test(code)) return 30;

  // STAR Market and ChiNext: 20cm. Risk-warning shares on these boards still
  // follow the board's 20% band, so do not apply the main-board ST 5cm rule.
  if (/^(688|689|300|301|302)/.test(code)) return 20;

  // Main-board risk-warning shares: 5cm. Everything else defaults to 10cm.
  return st ? 5 : 10;
}

function isLimitMove(stock: SinaStock, direction: "up" | "down"): boolean {
  const pct = Number(stock.changepercent);
  if (!Number.isFinite(pct)) return false;
  const limit = priceLimitPercent(stock);
  const tolerance = limit <= 5 ? 0.15 : 0.25;
  return direction === "up" ? pct >= limit - tolerance : pct <= -limit + tolerance;
}

function touchedLimitUp(stock: SinaStock): boolean {
  const high = Number(stock.high);
  const settlement = Number(stock.settlement);
  if (!Number.isFinite(high) || !Number.isFinite(settlement) || settlement <= 0) return false;
  const limit = priceLimitPercent(stock);
  const target = settlement * (1 + limit / 100);
  const tolerance = limit <= 5 ? 0.0015 : 0.0025;
  return high >= target * (1 - tolerance);
}

function score01(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  if (max <= min) return 0;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function beijingDateKey(now: Date = new Date()): string {
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const beijing = new Date(utc + 8 * 3_600_000);
  const year = beijing.getUTCFullYear();
  const month = String(beijing.getUTCMonth() + 1).padStart(2, "0");
  const day = String(beijing.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function buildPreviousLimitUpStats(
  stocks: SinaStock[],
  previousLimitUps: PreviousLimitUpStock[],
): PreviousLimitUpStats {
  const byCode = new Map(stocks.map((stock) => [stockCode(stock), stock]));
  const matched = previousLimitUps
    .map((stock) => byCode.get(stock.code))
    .filter((stock): stock is SinaStock => Boolean(stock));

  if (matched.length === 0) {
    return {
      count: previousLimitUps.length,
      available: false,
      averageChangePercent: null,
      redCount: 0,
      greenCount: 0,
      limitUpAgain: 0,
    };
  }

  const changes = matched
    .map((stock) => Number(stock.changepercent))
    .filter((pct) => Number.isFinite(pct));
  const averageChangePercent = changes.length
    ? round1(changes.reduce((sum, pct) => sum + pct, 0) / changes.length)
    : null;

  return {
    count: matched.length,
    available: true,
    averageChangePercent,
    redCount: changes.filter((pct) => pct > 0).length,
    greenCount: changes.filter((pct) => pct < 0).length,
    limitUpAgain: matched.filter((stock) => isLimitMove(stock, "up")).length,
  };
}

function jitter(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((r) => setTimeout(r, ms));
}

function classifyBuckets(stocks: SinaStock[], previousLimitUps: PreviousLimitUpStock[] = []) {
  // Cumulative buckets: geX = count of pct >= X; leNegX = count of pct <= -X
  const buckets = {
    ge20: 0, ge15: 0, ge10: 0, ge5: 0, gt0: 0, eq0: 0,
    lt0: 0, leNeg5: 0, leNeg10: 0, leNeg15: 0, leNeg20: 0,
  };
  let upCount = 0, downCount = 0, flatCount = 0;
  let limitUp = 0, limitDown = 0, limitUpNonST = 0, limitDownNonST = 0;
  let touchedLimitUpCount = 0, failedLimitUpCount = 0;
  const changes: number[] = [];
  const limitUpStocks: PreviousLimitUpStock[] = [];

  for (const s of stocks) {
    const pct = Number(s.changepercent);
    if (!Number.isFinite(pct)) continue;
    const st = isST(s.name);
    changes.push(pct);

    if (pct > 0) upCount++;
    else if (pct < 0) downCount++;
    else flatCount++;

    if (pct >= 20) buckets.ge20++;
    if (pct >= 15) buckets.ge15++;
    if (pct >= 10) buckets.ge10++;
    if (pct >= 5) buckets.ge5++;
    if (pct > 0) buckets.gt0++;
    if (pct === 0) buckets.eq0++;
    if (pct < 0) buckets.lt0++;
    if (pct <= -5) buckets.leNeg5++;
    if (pct <= -10) buckets.leNeg10++;
    if (pct <= -15) buckets.leNeg15++;
    if (pct <= -20) buckets.leNeg20++;

    const isUpLimit = isLimitMove(s, "up");
    if (touchedLimitUp(s)) touchedLimitUpCount++;

    if (isUpLimit) {
      limitUp++;
      if (!st) limitUpNonST++;
      limitUpStocks.push({
        symbol: s.symbol,
        code: stockCode(s),
        name: s.name,
        changepercent: Number(s.changepercent) || 0,
      });
    } else if (touchedLimitUp(s)) {
      failedLimitUpCount++;
    }
    if (isLimitMove(s, "down")) {
      limitDown++;
      if (!st) limitDownNonST++;
    }
  }

  const total = upCount + downCount + flatCount;
  const upRatio = total > 0 ? upCount / total : 0.5;
  const changePercent = total > 0 ? round1(((upCount - downCount) / total) * 100) : 0;
  const marketMedian = median(changes);
  const averageChangePercent = average(changes);
  const strongUpCount = buckets.ge5;
  const strongDownCount = buckets.leNeg5;
  const strongBalance = total > 0 ? (strongUpCount - strongDownCount) / total : 0;
  const boardAttempts = limitUpNonST + failedLimitUpCount;
  const sealRate = boardAttempts > 0 ? round1((limitUpNonST / boardAttempts) * 100) : null;
  const failRate = boardAttempts > 0 ? round1((failedLimitUpCount / boardAttempts) * 100) : null;
  const previousLimitUp = buildPreviousLimitUpStats(stocks, previousLimitUps);
  const breadthScore = score01(upRatio, 0.25, 0.65);
  const medianScore = marketMedian === null ? 0.5 : score01(marketMedian, -2.5, 2.5);
  const averageScore = averageChangePercent === null ? 0.5 : score01(averageChangePercent, -2, 2);
  const strongSpreadScore = score01(strongBalance, -0.08, 0.08);
  const downsidePressureScore = 1 - score01(limitDownNonST, 0, 60);
  const shortTermScore = round1(
    (
      score01(limitUpNonST, 5, 100) * 0.35 +
      (sealRate === null ? 0.5 : score01(sealRate, 40, 85)) * 0.35 +
      (failRate === null ? 0.5 : (1 - score01(failRate, 15, 55))) * 0.2 +
      (1 - score01(limitDownNonST, 0, 60)) * 0.1
    ) * 100,
  );
  const components = [
    { score: breadthScore, weight: 34 },
    { score: medianScore, weight: 30 },
    { score: averageScore, weight: 12 },
    { score: strongSpreadScore, weight: 12 },
    { score: downsidePressureScore, weight: 8 },
    { score: shortTermScore / 100, weight: 4 },
  ];
  if (previousLimitUp.available && previousLimitUp.averageChangePercent !== null) {
    components.push({ score: score01(previousLimitUp.averageChangePercent, -5, 5), weight: 4 });
  }
  const totalWeight = components.reduce((sum, item) => sum + item.weight, 0);
  const temperature = round1(
    components.reduce((sum, item) => sum + item.score * item.weight, 0) / totalWeight * 100,
  );

  return {
    upCount, downCount, flatCount, temperature, changePercent,
    marketMedian: marketMedian === null ? null : round1(marketMedian),
    averageChangePercent: averageChangePercent === null ? null : round1(averageChangePercent),
    strongUpCount,
    strongDownCount,
    shortTermScore,
    limitUp, limitUpNonST, limitDown, limitDownNonST,
    touchedLimitUp: touchedLimitUpCount,
    failedLimitUp: failedLimitUpCount,
    sealRate,
    failRate,
    previousLimitUp,
    limitUpStocks,
    buckets,
  };
}

async function fetchSinaPages(): Promise<SinaStock[]> {
  const pages = Array.from({ length: SINA_PAGES_ESTIMATE }, (_, i) => i + 1);
  await jitter(0, 200);
  const results = await Promise.all(
    pages.map(async (page) => {
      await jitter(0, 30);
      const url = `${SINA_BASE_URL}?page=${page}&num=${SINA_PAGE_SIZE}&sort=symbol&asc=1&node=hs_a&_s_r_a=page`;
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": "Mozilla/5.0", Referer: "https://money.finance.sina.com.cn/" },
          cache: "no-store",
        });
        if (!res.ok) return [];
        const text = await res.text();
        const data = JSON.parse(text);
        return Array.isArray(data) ? (data as SinaStock[]) : [];
      } catch {
        return [];
      }
    })
  );
  return results.flat();
}

async function persistSnapshot(stats: ReturnType<typeof classifyBuckets>): Promise<void> {
  const value = JSON.stringify({
    ...stats,
    source: "sina",
    snapshotDate: beijingDateKey(),
    updatedAt: new Date().toISOString(),
  });
  await prisma.systemSettings.upsert({
    where: { key: "stock_temperature" },
    update: { value },
    create: { key: "stock_temperature", value, description: "A-share market temperature data from self-fetch" },
  });
}

async function fetchAndStoreFromSina(): Promise<boolean> {
  try {
    const previous = await prisma.systemSettings.findUnique({ where: { key: "stock_temperature" } });
    const previousStored = previous ? parseStored(previous.value) : null;
    const previousLimitUps =
      previousStored?.snapshotDate && previousStored.snapshotDate !== beijingDateKey()
        ? previousStored.limitUpStocks ?? []
        : [];
    const stocks = await fetchSinaPages();
    if (stocks.length === 0) return false;
    const stats = classifyBuckets(stocks, Array.isArray(previousLimitUps) ? previousLimitUps : []);
    await persistSnapshot(stats);
    return true;
  } catch (e) {
    console.error("Sina self-fetch failed:", e);
    return false;
  }
}

function parseStored(value: string): Record<string, any> {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export async function GET() {
  try {
    const cached = await prisma.systemSettings.findUnique({
      where: { key: "stock_temperature" },
    });

    const now = Date.now();
    const stored = cached ? parseStored(cached.value) : null;
    const storedUpdatedAt = stored?.updatedAt ? new Date(stored.updatedAt).getTime() : 0;
    const ageMs = storedUpdatedAt ? now - storedUpdatedAt : Infinity;
    const isStale = ageMs > STALE_THRESHOLD_MS;
    const isLegacySnapshot = Boolean(
      stored &&
      (
        typeof stored.marketMedian === "undefined" ||
        typeof stored.averageChangePercent === "undefined" ||
        typeof stored.strongUpCount === "undefined" ||
        typeof stored.shortTermScore === "undefined" ||
        typeof stored.snapshotDate === "undefined"
      ),
    );
    const canFetch = now - lastFetchAttempt > FETCH_DEDUP_MS;

    if ((isStale || isLegacySnapshot) && canFetch) {
      lastFetchAttempt = now;
      if (isLegacySnapshot) {
        const refreshed = await fetchAndStoreFromSina();
        if (refreshed) {
          const next = await prisma.systemSettings.findUnique({ where: { key: "stock_temperature" } });
          const nextStored = next ? parseStored(next.value) : null;
          if (nextStored) {
            return NextResponse.json(
              { ...nextStored, timestamp: nextStored.updatedAt, cached: true },
              {
                headers: {
                  "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
                },
              },
            );
          }
        }
      }
      if (cached && stored) {
        void fetchAndStoreFromSina();
        return NextResponse.json(
          { ...stored, timestamp: stored.updatedAt, cached: true },
          {
            headers: {
              "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
            },
          }
        );
      }
    }

    if (cached && stored) {
      return NextResponse.json(
        { ...stored, timestamp: stored.updatedAt, cached: true },
        {
          headers: {
            "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          },
        }
      );
    }

    if (canFetch) {
      lastFetchAttempt = now;
      void fetchAndStoreFromSina();
    }

    return NextResponse.json(
      { error: "no_data", pending: true },
      {
        status: 202,
        headers: {
          "Cache-Control": "public, s-maxage=10, stale-while-revalidate=60",
        },
      },
    );
  } catch (error) {
    console.error("Stock temperature error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
