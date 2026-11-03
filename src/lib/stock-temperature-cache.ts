import { NextResponse } from "next/server";

export function beijingDateKey(now: Date = new Date()): string {
  // 固定 +08:00 偏移，不依赖宿主机本地时区。
  //
  // 之前用 getTimezoneOffset() 换算：在 UTC 机器上正确，但在
  // Asia/Shanghai 机器上会退化成 UTC 日期（慢 8 小时）——
  // 而生产容器正是 TZ=Asia/Shanghai，于是"今天/昨天"的快照判定整体错位。
  const beijing = new Date(now.getTime() + 8 * 3_600_000);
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
