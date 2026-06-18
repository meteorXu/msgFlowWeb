import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { beijingDateKey, cachedTemperatureResponse, isLegacySnapshot, parseStored } from "@/lib/stock-temperature-cache";
import { classifyBuckets } from "@/lib/stock-temperature-model";
import type { SinaStock } from "@/lib/stock-temperature-types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STALE_THRESHOLD_MS = 5 * 60 * 1000;
const FETCH_DEDUP_MS = 30 * 1000;
const SINA_PAGE_SIZE = 100;
const SINA_BASE_URL =
  "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData";
const SINA_PAGES_ESTIMATE = 60;

let lastFetchAttempt = 0;

function jitter(minMs: number, maxMs: number): Promise<void> {
  const ms = Math.floor(minMs + Math.random() * (maxMs - minMs));
  return new Promise((r) => setTimeout(r, ms));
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
    const legacySnapshot = isLegacySnapshot(stored);
    const canFetch = now - lastFetchAttempt > FETCH_DEDUP_MS;

    if ((isStale || legacySnapshot) && canFetch) {
      lastFetchAttempt = now;
      if (legacySnapshot) {
        const refreshed = await fetchAndStoreFromSina();
        if (refreshed) {
          const next = await prisma.systemSettings.findUnique({ where: { key: "stock_temperature" } });
          const nextStored = next ? parseStored(next.value) : null;
          if (nextStored) {
            return cachedTemperatureResponse(nextStored, 30, 60);
          }
        }
      }
      if (cached && stored) {
        void fetchAndStoreFromSina();
        return cachedTemperatureResponse(stored, 30, 60);
      }
    }

    if (cached && stored) {
      return cachedTemperatureResponse(stored, 60, 300);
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
