import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

function beijingDateKey(now: Date = new Date()): string {
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const beijing = new Date(utc + 8 * 3_600_000);
  const year = beijing.getUTCFullYear();
  const month = String(beijing.getUTCMonth() + 1).padStart(2, "0");
  const day = String(beijing.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export async function POST(req: NextRequest) {
  try {
    const data = await req.json();
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

    // Hardcoded token for crawler
    const validToken = "f3639f58cf3abb68b5fd963f898fefcefa12c6bb8ebfb92d7ae4b298d2bcd199";

    if (token !== validToken) {
      console.log("Auth failed:", { received: token, expected: validToken, envSecret: process.env.NEXTAUTH_SECRET ? "set" : "not set" });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const {
      upCount,
      downCount,
      flatCount,
      temperature,
      changePercent,
      source,
      limitUp,
      limitUpNonST,
      limitDown,
      limitDownNonST,
      marketMedian,
      averageChangePercent,
      strongUpCount,
      strongDownCount,
      shortTermScore,
      touchedLimitUp,
      failedLimitUp,
      sealRate,
      failRate,
      previousLimitUp,
      limitUpStocks,
      buckets,
    } = data;

    if (typeof temperature !== "number") {
      return NextResponse.json({ error: "Invalid data" }, { status: 400 });
    }

    await prisma.systemSettings.upsert({
      where: { key: "stock_temperature" },
      update: {
        value: JSON.stringify({
          upCount: upCount || 0,
          downCount: downCount || 0,
          flatCount: flatCount || 0,
          temperature,
          changePercent: changePercent || 0,
          source: source || "manual",
          limitUp: limitUp || 0,
          limitUpNonST: limitUpNonST || 0,
          limitDown: limitDown || 0,
          limitDownNonST: limitDownNonST || 0,
          marketMedian: typeof marketMedian === "number" ? marketMedian : null,
          averageChangePercent: typeof averageChangePercent === "number" ? averageChangePercent : null,
          strongUpCount: strongUpCount || 0,
          strongDownCount: strongDownCount || 0,
          shortTermScore: typeof shortTermScore === "number" ? shortTermScore : null,
          touchedLimitUp: touchedLimitUp || 0,
          failedLimitUp: failedLimitUp || 0,
          sealRate: typeof sealRate === "number" ? sealRate : null,
          failRate: typeof failRate === "number" ? failRate : null,
          previousLimitUp: previousLimitUp || null,
          limitUpStocks: Array.isArray(limitUpStocks) ? limitUpStocks : [],
          buckets: buckets || {},
          snapshotDate: beijingDateKey(),
          updatedAt: new Date().toISOString(),
        }),
      },
      create: {
        key: "stock_temperature",
        value: JSON.stringify({
          upCount: upCount || 0,
          downCount: downCount || 0,
          flatCount: flatCount || 0,
          temperature,
          changePercent: changePercent || 0,
          source: source || "manual",
          limitUp: limitUp || 0,
          limitUpNonST: limitUpNonST || 0,
          limitDown: limitDown || 0,
          limitDownNonST: limitDownNonST || 0,
          marketMedian: typeof marketMedian === "number" ? marketMedian : null,
          averageChangePercent: typeof averageChangePercent === "number" ? averageChangePercent : null,
          strongUpCount: strongUpCount || 0,
          strongDownCount: strongDownCount || 0,
          shortTermScore: typeof shortTermScore === "number" ? shortTermScore : null,
          touchedLimitUp: touchedLimitUp || 0,
          failedLimitUp: failedLimitUp || 0,
          sealRate: typeof sealRate === "number" ? sealRate : null,
          failRate: typeof failRate === "number" ? failRate : null,
          previousLimitUp: previousLimitUp || null,
          limitUpStocks: Array.isArray(limitUpStocks) ? limitUpStocks : [],
          buckets: buckets || {},
          snapshotDate: beijingDateKey(),
          updatedAt: new Date().toISOString(),
        }),
        description: "A-share market temperature data from crawler",
      },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Stock temperature push error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
