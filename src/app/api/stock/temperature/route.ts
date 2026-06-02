import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function GET() {
  try {
    // Try to read from database first (updated by crawler)
    const cached = await prisma.systemSettings.findUnique({
      where: { key: "stock_temperature" },
    });

    if (cached) {
      const data = JSON.parse(cached.value);
      const storedUpdatedAt = data.updatedAt;
      return NextResponse.json({
        ...data,
        timestamp: storedUpdatedAt || new Date().toISOString(),
        cached: true,
      });
    }

    // Fallback if no data in DB
    return NextResponse.json({
      upCount: 3000,
      downCount: 1500,
      flatCount: 500,
      temperature: 55,
      changePercent: 0.5,
      timestamp: new Date().toISOString(),
      source: "no_data",
    });
  } catch (error) {
    console.error("Stock temperature error:", error);
    return NextResponse.json({
      upCount: 3000,
      downCount: 1500,
      flatCount: 500,
      temperature: 55,
      changePercent: 0.5,
      timestamp: new Date().toISOString(),
      source: "error",
    });
  }
}
