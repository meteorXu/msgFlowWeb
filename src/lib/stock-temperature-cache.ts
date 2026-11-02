import { NextResponse } from "next/server";

export function beijingDateKey(now: Date = new Date()): string {
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const beijing = new Date(utc + 8 * 3_600_000);
  const year = beijing.getUTCFullYear();
  const month = String(beijing.getUTCMonth() + 1).padStart(2, "0");
  const day = String(beijing.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseStored(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function isLegacySnapshot(stored: Record<string, unknown> | null): boolean {
  return Boolean(
    stored &&
    (
      typeof stored.marketMedian === "undefined" ||
      typeof stored.averageChangePercent === "undefined" ||
      typeof stored.strongUpCount === "undefined" ||
      typeof stored.shortTermScore === "undefined" ||
      typeof stored.snapshotDate === "undefined"
    ),
  );
}

export function cachedTemperatureResponse(
  stored: Record<string, unknown>,
  sMaxage: number,
  staleWhileRevalidate: number,
) {
  return NextResponse.json(
    { ...stored, timestamp: stored.updatedAt, cached: true },
    {
      headers: {
        "Cache-Control": `public, s-maxage=${sMaxage}, stale-while-revalidate=${staleWhileRevalidate}`,
      },
    },
  );
}
