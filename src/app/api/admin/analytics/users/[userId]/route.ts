import { NextRequest, NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import {
  loadAdminUserAnalytics,
  normalizeUserAnalyticsDays,
} from "@/lib/admin-user-analytics-service";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { userId } = await params;
  const days = normalizeUserAnalyticsDays(req.nextUrl.searchParams.get("days"));
  const analytics = await loadAdminUserAnalytics(userId, days);

  if (!analytics) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json(analytics);
}
