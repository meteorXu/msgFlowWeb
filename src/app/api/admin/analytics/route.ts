import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// GET /api/admin/analytics
// Returns aggregated page view + action stats over the last `days` days (default 7).
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // require admin role (mirrors /api/admin/* check pattern)
  const admin = await prisma.admin.findUnique({
    where: { id: session.user.id },
  });
  // Also allow direct session.role check for admin layout pages
  // (Admin model is separate from User model; in this codebase admin login
  //  uses Admin model. Layout pages call this for convenience.)
  if (!admin && (session.user as any).role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const days = Math.max(1, Math.min(90, Number(req.nextUrl.searchParams.get("days") ?? 7)));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  // Top paths by total page_view events (duration-weighted)
  const topPaths = await prisma.pageEvent.groupBy({
    by: ["path"],
    where: { eventType: "page_view", createdAt: { gte: since } },
    _count: { _all: true },
    _sum: { durationMs: true },
    orderBy: { _count: { path: "desc" } },
    take: 20,
  });

  // Daily unique users + total events
  const daily = await prisma.$queryRaw<
    { day: Date; unique_users: bigint; total_events: bigint; avg_dur_ms: number | null }[]
  >`
    SELECT
      date_trunc('day', "createdAt")::date AS day,
      COUNT(DISTINCT "userId") AS unique_users,
      COUNT(*) AS total_events,
      AVG("durationMs")::float AS avg_dur_ms
    FROM "PageEvent"
    WHERE "createdAt" >= ${since} AND "eventType" = 'page_view'
    GROUP BY 1
    ORDER BY 1 ASC
  `;

  // Action breakdown
  const actionBreakdown = await prisma.pageEvent.groupBy({
    by: ["path"],
    where: { eventType: "action", createdAt: { gte: since } },
    _count: { _all: true },
    orderBy: { _count: { path: "desc" } },
    take: 20,
  });

  // Recent activity — most recent events for activity feed
  const recent = await prisma.pageEvent.findMany({
    where: { createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      eventType: true,
      path: true,
      durationMs: true,
      meta: true,
      createdAt: true,
      user: { select: { email: true } },
    },
  });

  // Aggregate dwell time per user — who's on which page the most
  const dwell = await prisma.$queryRaw<
    { userId: string; email: string; total_dur_ms: bigint; view_count: bigint }[]
  >`
    SELECT
      pe."userId",
      u.email,
      SUM(pe."durationMs")::bigint AS total_dur_ms,
      COUNT(*)::bigint AS view_count
    FROM "PageEvent" pe
    JOIN "User" u ON u.id = pe."userId"
    WHERE pe."eventType" = 'page_view'
      AND pe."createdAt" >= ${since}
      AND pe."durationMs" IS NOT NULL
    GROUP BY pe."userId", u.email
    ORDER BY total_dur_ms DESC
    LIMIT 30
  `;

  return NextResponse.json({
    days,
    topPaths: topPaths.map((p) => ({
      path: p.path,
      views: p._count._all,
      totalDurMs: p._sum.durationMs ?? 0,
      avgDurMs: p._count._all > 0 ? Math.round((p._sum.durationMs ?? 0) / p._count._all) : 0,
    })),
    daily: daily.map((d) => ({
      day: d.day.toISOString().slice(0, 10),
      uniqueUsers: Number(d.unique_users),
      totalEvents: Number(d.total_events),
      avgDurMs: d.avg_dur_ms ? Math.round(d.avg_dur_ms) : 0,
    })),
    actions: actionBreakdown.map((a) => ({
      path: a.path,
      count: a._count._all,
    })),
    dwell: dwell.map((d) => ({
      userId: d.userId,
      email: d.email,
      totalDurMs: Number(d.total_dur_ms),
      viewCount: Number(d.view_count),
    })),
    recent: recent.map((r) => ({
      id: r.id,
      eventType: r.eventType,
      path: r.path,
      durationMs: r.durationMs,
      meta: r.meta ? safeParse(r.meta) : null,
      email: r.user.email,
      createdAt: r.createdAt.toISOString(),
    })),
  });
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
