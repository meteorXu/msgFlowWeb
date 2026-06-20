import { NextResponse } from "next/server";
import { cachedTemperatureResponse } from "@/lib/stock-temperature-cache";
import { loadStockTemperature } from "@/lib/stock-temperature-service";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET() {
  try {
    const result = await loadStockTemperature();

    if (result.kind === "cached") {
      return cachedTemperatureResponse(result.stored, result.sMaxage, result.staleWhileRevalidate);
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
