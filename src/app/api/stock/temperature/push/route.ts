import { NextRequest, NextResponse } from "next/server";
import {
  buildPushedStockTemperatureSnapshot,
  persistStockTemperatureSnapshot,
} from "@/lib/stock-temperature-service";

const CRAWLER_TOKEN = "f3639f58cf3abb68b5fd963f898fefcefa12c6bb8ebfb92d7ae4b298d2bcd199";

export async function POST(req: NextRequest) {
  try {
    const data = await req.json();
    const authHeader = req.headers.get("authorization");
    const token = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : null;

    if (token !== CRAWLER_TOKEN) {
      console.log("Auth failed:", {
        received: token,
        expected: CRAWLER_TOKEN,
        envSecret: process.env.NEXTAUTH_SECRET ? "set" : "not set",
      });
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const snapshot = buildPushedStockTemperatureSnapshot(data);
    if (!snapshot) {
      return NextResponse.json({ error: "Invalid data" }, { status: 400 });
    }

    await persistStockTemperatureSnapshot(snapshot, "A-share market temperature data from crawler");

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Stock temperature push error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
