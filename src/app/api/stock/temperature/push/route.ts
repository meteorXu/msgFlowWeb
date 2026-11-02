import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { logError, logWarn } from "@/lib/server-log";
import {
  buildPushedStockTemperatureSnapshot,
  persistStockTemperatureSnapshot,
} from "@/lib/stock-temperature-service";

export async function POST(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "STOCK_TEMPERATURE_PUSH_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) {
    logWarn("stock_temperature_push", "denied", {
      dedicatedSecretConfigured: Boolean(process.env.STOCK_TEMPERATURE_PUSH_SECRET),
    });
    return authError;
  }

  try {
    const data = await req.json();
    const snapshot = buildPushedStockTemperatureSnapshot(data);
    if (!snapshot) {
      return NextResponse.json({ error: "Invalid data" }, { status: 400 });
    }

    await persistStockTemperatureSnapshot(snapshot, "A-share market temperature data from crawler");

    return NextResponse.json({ success: true });
  } catch (error) {
    logError("stock_temperature_push", "failed", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
