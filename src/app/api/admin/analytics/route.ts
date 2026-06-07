import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";

// GET /api/admin/analytics
// Returns aggregated page view + action stats over the last `days` days (default 1).
export async function GET(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const days = Math.max(1, Math.min(90, Number(req.nextUrl.searchParams.get("days") ?? 1)));
  const recentPage = Math.max(1, Number(req.nextUrl.searchParams.get("recentPage") ?? 1));
  const recentPageSize = 30;
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const recentWhere = { createdAt: { gte: since } };

  const summaryPromise = prisma.$queryRaw<
    {
      total_events: bigint;
      unique_users: bigint;
      page_views: bigint;
      actions: bigint;
      total_dwell_ms: bigint | null;
    }[]
  >`
    SELECT
      COUNT(*) AS total_events,
      COUNT(DISTINCT "userId") AS unique_users,
      COUNT(*) FILTER (WHERE "eventType" = 'page_view') AS page_views,
      COUNT(*) FILTER (WHERE "eventType" = 'action') AS actions,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dwell_ms
    FROM "PageEvent"
    WHERE "createdAt" >= ${since}
  `;

  const topPathsPromise = prisma.$queryRaw<
    { path: string; views: bigint; total_dur_ms: bigint | null; duration_samples: bigint }[]
  >`
    SELECT
      "path",
      COUNT(*)::bigint AS views,
      COALESCE(SUM("durationMs") FILTER (WHERE "durationMs" IS NOT NULL), 0)::bigint AS total_dur_ms,
      COUNT("durationMs")::bigint AS duration_samples
    FROM "PageEvent"
    WHERE "createdAt" >= ${since} AND "eventType" = 'page_view'
    GROUP BY "path"
    ORDER BY views DESC
    LIMIT 20
  `;

  // Daily unique users + total events
  const dailyPromise = prisma.$queryRaw<
    {
      day: Date;
      unique_users: bigint;
      total_events: bigint;
      page_views: bigint;
      actions: bigint;
      avg_dur_ms: number | null;
    }[]
  >`
    SELECT
      date_trunc('day', "createdAt")::date AS day,
      COUNT(DISTINCT "userId") AS unique_users,
      COUNT(*) AS total_events,
      COUNT(*) FILTER (WHERE "eventType" = 'page_view') AS page_views,
      COUNT(*) FILTER (WHERE "eventType" = 'action') AS actions,
      AVG("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      )::float AS avg_dur_ms
    FROM "PageEvent"
    WHERE "createdAt" >= ${since}
    GROUP BY 1
    ORDER BY 1 ASC
  `;

  // Action breakdown
  const actionBreakdownPromise = prisma.pageEvent.groupBy({
    by: ["path"],
    where: { eventType: "action", createdAt: { gte: since } },
    _count: { _all: true },
    orderBy: { _count: { path: "desc" } },
    take: 20,
  });

  // Recent activity — most recent events for activity feed
  const recentPromise = prisma.pageEvent.findMany({
    where: recentWhere,
    orderBy: { createdAt: "desc" },
    skip: (recentPage - 1) * recentPageSize,
    take: recentPageSize,
    select: {
      id: true,
      eventType: true,
      path: true,
      durationMs: true,
      meta: true,
      createdAt: true,
      user: { select: { email: true, name: true } },
    },
  });

  // Aggregate dwell time per user — who's on which page the most
  const recentTotalPromise = prisma.pageEvent.count({
    where: recentWhere,
  });

  const dwellPromise = prisma.$queryRaw<
    {
      userId: string;
      email: string;
      username: string | null;
      total_dur_ms: bigint;
      view_count: bigint;
      event_count: bigint;
      last_seen_at: Date;
    }[]
  >`
    SELECT
      pe."userId",
      u.email,
      u.name AS username,
      COALESCE(SUM(pe."durationMs") FILTER (
        WHERE pe."eventType" = 'page_view' AND pe."durationMs" IS NOT NULL
      ), 0)::bigint AS total_dur_ms,
      COUNT(*) FILTER (WHERE pe."eventType" = 'page_view')::bigint AS view_count,
      COUNT(*)::bigint AS event_count,
      MAX(pe."createdAt") AS last_seen_at
    FROM "PageEvent" pe
    JOIN "User" u ON u.id = pe."userId"
    WHERE pe."createdAt" >= ${since}
    GROUP BY pe."userId", u.email, u.name
    ORDER BY total_dur_ms DESC, event_count DESC, last_seen_at DESC
    LIMIT 30
  `;

  const [[summary], topPaths, daily, actionBreakdown, recent, recentTotal, dwell] =
    await Promise.all([
      summaryPromise,
      topPathsPromise,
      dailyPromise,
      actionBreakdownPromise,
      recentPromise,
      recentTotalPromise,
      dwellPromise,
    ]);

  return NextResponse.json({
    days,
    summary: {
      totalEvents: Number(summary?.total_events ?? 0),
      uniqueUsers: Number(summary?.unique_users ?? 0),
      peakDailyUsers: daily.reduce((max, d) => Math.max(max, Number(d.unique_users)), 0),
      pageViews: Number(summary?.page_views ?? 0),
      actions: Number(summary?.actions ?? 0),
      totalDwellMs: Number(summary?.total_dwell_ms ?? 0),
    },
    topPaths: topPaths.map((p) => ({
      path: p.path,
      views: Number(p.views),
      totalDurMs: Number(p.total_dur_ms ?? 0),
      avgDurMs:
        Number(p.duration_samples) > 0
          ? Math.round(Number(p.total_dur_ms ?? 0) / Number(p.duration_samples))
          : 0,
    })),
    daily: daily.map((d) => ({
      day: d.day.toISOString().slice(0, 10),
      uniqueUsers: Number(d.unique_users),
      totalEvents: Number(d.total_events),
      pageViews: Number(d.page_views),
      actions: Number(d.actions),
      avgDurMs: d.avg_dur_ms ? Math.round(d.avg_dur_ms) : 0,
    })),
    actions: actionBreakdown.map((a) => ({
      path: a.path,
      count: a._count._all,
    })),
    dwell: dwell.map((d) => ({
      userId: d.userId,
      email: d.email,
      username: d.username,
      totalDurMs: Number(d.total_dur_ms),
      viewCount: Number(d.view_count),
      eventCount: Number(d.event_count),
      lastSeenAt: d.last_seen_at.toISOString(),
    })),
    recent: {
      page: recentPage,
      pageSize: recentPageSize,
      total: recentTotal,
      totalPages: Math.max(1, Math.ceil(recentTotal / recentPageSize)),
      items: recent.map((r) => ({
        id: r.id,
        eventType: r.eventType,
        path: r.path,
        durationMs: r.durationMs,
        meta: r.meta ? safeParse(r.meta) : null,
        email: r.user.email,
        username: r.user.name,
        createdAt: r.createdAt.toISOString(),
      })),
    },
  });
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
