import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

// Health probe must never be cached — a cached 200 would mask a real outage.
export const dynamic = "force-dynamic";
export const revalidate = 0;

// GET /api/health - Liveness + DB reachability probe for uptime monitors.
// Returns 200 when the app can reach Postgres, 503 otherwise.
export async function GET() {
  const startedAt = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;

    return NextResponse.json(
      { status: "ok", db: "up", latencyMs: Date.now() - startedAt },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Health check failed:", error);

    return NextResponse.json(
      { status: "degraded", db: "down", latencyMs: Date.now() - startedAt },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
