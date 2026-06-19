import { NextRequest, NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { loadAdminAnalytics } from "@/lib/admin-analytics";
import { cachedJson } from "@/lib/cache";

export const dynamic = "force-dynamic";

const ANALYTICS_CACHE_TTL_SECONDS = 120;

export async function GET(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const days = Math.max(1, Math.min(90, Number(req.nextUrl.searchParams.get("days") ?? 1)));
  const recentPage = Math.max(1, Number(req.nextUrl.searchParams.get("recentPage") ?? 1));
  const payload = await cachedJson(
    `api:admin:analytics:v1:${days}:${recentPage}`,
    ANALYTICS_CACHE_TTL_SECONDS,
    () => loadAdminAnalytics(days, recentPage),
  );

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, max-age=30" },
  });
}
