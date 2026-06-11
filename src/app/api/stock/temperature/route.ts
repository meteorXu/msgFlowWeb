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
const SYNC_FETCH_TIMEOUT_MS = 25_000;

let lastFetchAttempt = 0;

interface SinaStock {
  symbol: string;
  code: string;
  name: string;
  trade: string;
  pricechange: number;
  changepercent: number;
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

function jitter(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((r) => setTimeout(r, ms));
}

function classifyBuckets(stocks: SinaStock[]) {
  // Cumulative buckets: geX = count of pct >= X; leNegX = count of pct <= -X
  const buckets = {
    ge20: 0, ge15: 0, ge10: 0, ge5: 0, gt0: 0, eq0: 0,
    lt0: 0, leNeg5: 0, leNeg10: 0, leNeg15: 0, leNeg20: 0,
  };
  let upCount = 0, downCount = 0, flatCount = 0;
  let limitUp = 0, limitDown = 0, limitUpNonST = 0, limitDownNonST = 0;

  for (const s of stocks) {
    const pct = Number(s.changepercent);
    if (!Number.isFinite(pct)) continue;
    const st = isST(s.name);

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

    if (isLimitMove(s, "up")) {
      limitUp++;
      if (!st) limitUpNonST++;
    }
    if (isLimitMove(s, "down")) {
      limitDown++;
      if (!st) limitDownNonST++;
    }
  }

  const total = upCount + downCount + flatCount;
  const temperature = total > 0 ? Math.round((upCount / total) * 100 * 10) / 10 : 50;
  const changePercent = total > 0 ? Math.round(((upCount - downCount) / total) * 100 * 10) / 10 : 0;

  return {
    upCount, downCount, flatCount, temperature, changePercent,
    limitUp, limitUpNonST, limitDown, limitDownNonST, buckets,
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
  const value = JSON.stringify({ ...stats, source: "sina", updatedAt: new Date().toISOString() });
  await prisma.systemSettings.upsert({
    where: { key: "stock_temperature" },
    update: { value },
    create: { key: "stock_temperature", value, description: "A-share market temperature data from self-fetch" },
  });
}

async function fetchAndStoreFromSina(): Promise<boolean> {
  try {
    const stocks = await fetchSinaPages();
    if (stocks.length === 0) return false;
    const stats = classifyBuckets(stocks);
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
    const canFetch = now - lastFetchAttempt > FETCH_DEDUP_MS;

    if (isStale && canFetch) {
      lastFetchAttempt = now;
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SYNC_FETCH_TIMEOUT_MS);
    try {
      lastFetchAttempt = now;
      const stocks = await fetchSinaPages();
      clearTimeout(timer);
      if (stocks.length > 0) {
        const stats = classifyBuckets(stocks);
        await persistSnapshot(stats);
        return NextResponse.json(
          { ...stats, source: "sina", timestamp: new Date().toISOString() },
          {
            headers: {
              "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
            },
          }
        );
      }
    } catch (e) {
      clearTimeout(timer);
      console.error("Sync Sina fetch failed:", e);
    }

    return NextResponse.json({ error: "no_data" }, { status: 503 });
  } catch (error) {
    console.error("Stock temperature error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
