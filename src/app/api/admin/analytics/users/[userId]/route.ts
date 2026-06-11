import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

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
  const days = Math.max(1, Math.min(90, Number(req.nextUrl.searchParams.get("days") ?? 7)));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const userPromise = prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, points: true, isVip: true, createdAt: true },
  });

  const eventsPromise = prisma.pageEvent.findMany({
    where: { userId, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: {
      id: true,
      eventType: true,
      path: true,
      durationMs: true,
      meta: true,
      createdAt: true,
    },
  });

  const summaryPromise = prisma.$queryRaw<
    {
      total_events: bigint;
      total_dwell_ms: bigint | null;
      page_views: bigint;
      actions: bigint;
      active_days: bigint;
    }[]
  >`
    SELECT
      COUNT(*)::bigint AS total_events,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dwell_ms,
      COUNT(*) FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NULL
      )::bigint AS page_views,
      COUNT(*) FILTER (WHERE "eventType" = 'action')::bigint AS actions,
      COUNT(DISTINCT date_trunc('day', "createdAt"))::bigint AS active_days
    FROM "PageEvent"
    WHERE "userId" = ${userId} AND "createdAt" >= ${since}
  `;

  const topPathsPromise = prisma.$queryRaw<
    {
      path: string;
      visits: bigint;
      actions: bigint;
      total_dur_ms: bigint | null;
      duration_samples: bigint;
      last_seen_at: Date;
    }[]
  >`
    SELECT
      "path",
      COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL)::bigint AS visits,
      COUNT(*) FILTER (WHERE "eventType" = 'action')::bigint AS actions,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dur_ms,
      COUNT(*) FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      )::bigint AS duration_samples,
      MAX("createdAt") AS last_seen_at
    FROM "PageEvent"
    WHERE "userId" = ${userId} AND "createdAt" >= ${since}
    GROUP BY "path"
    ORDER BY total_dur_ms DESC, actions DESC, visits DESC, last_seen_at DESC
    LIMIT 20
  `;

  const eventTypesPromise = prisma.pageEvent.groupBy({
    by: ["eventType"],
    where: { userId, createdAt: { gte: since } },
    _count: { _all: true },
    orderBy: { _count: { eventType: "desc" } },
  });

  const deviceSessionsPromise = prisma.$queryRaw<
    {
      device_type: string;
      os: string;
      browser: string;
      total_events: bigint;
      visits: bigint;
      actions: bigint;
      total_dur_ms: bigint | null;
      first_seen_at: Date;
      last_seen_at: Date;
    }[]
  >`
    SELECT
      COALESCE(NULLIF("meta"::jsonb ->> 'deviceType', ''), 'unknown') AS device_type,
      COALESCE(NULLIF("meta"::jsonb ->> 'os', ''), 'unknown') AS os,
      COALESCE(NULLIF("meta"::jsonb ->> 'browser', ''), 'unknown') AS browser,
      COUNT(*)::bigint AS total_events,
      COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL)::bigint AS visits,
      COUNT(*) FILTER (WHERE "eventType" = 'action')::bigint AS actions,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dur_ms,
      MIN("createdAt") AS first_seen_at,
      MAX("createdAt") AS last_seen_at
    FROM "PageEvent"
    WHERE "userId" = ${userId} AND "createdAt" >= ${since} AND "meta" IS NOT NULL
    GROUP BY 1, 2, 3
    ORDER BY last_seen_at DESC
  `;

  const [user, events, [summary], topPaths, eventTypes, deviceSessions] = await Promise.all([
    userPromise,
    eventsPromise,
    summaryPromise,
    topPathsPromise,
    eventTypesPromise,
    deviceSessionsPromise,
  ]);

  if (!user) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  return NextResponse.json({
    days,
    user: {
      ...user,
      createdAt: user.createdAt.toISOString(),
    },
    summary: {
      totalEvents: Number(summary?.total_events ?? 0),
      totalDwellMs: Number(summary?.total_dwell_ms ?? 0),
      pageViews: Number(summary?.page_views ?? 0),
      actions: Number(summary?.actions ?? 0),
      activeDays: Number(summary?.active_days ?? 0),
    },
    topPaths: topPaths.map((path) => ({
      path: path.path,
      views: Number(path.visits),
      actions: Number(path.actions),
      totalDurMs: Number(path.total_dur_ms ?? 0),
      avgDurMs:
        Number(path.duration_samples) > 0
          ? Math.round(Number(path.total_dur_ms ?? 0) / Number(path.duration_samples))
          : 0,
      lastSeenAt: path.last_seen_at.toISOString(),
    })),
    eventTypes: eventTypes.map((type) => ({
      eventType: type.eventType,
      count: type._count._all,
    })),
    deviceSessions: deviceSessions.map((item) => ({
      deviceType: item.device_type,
      os: item.os,
      browser: item.browser,
      totalEvents: Number(item.total_events),
      views: Number(item.visits),
      actions: Number(item.actions),
      totalDurMs: Number(item.total_dur_ms ?? 0),
      firstSeenAt: item.first_seen_at.toISOString(),
      lastSeenAt: item.last_seen_at.toISOString(),
    })),
    events: events.map((event) => ({
      ...event,
      createdAt: event.createdAt.toISOString(),
      meta: event.meta ? safeParse(event.meta) : null,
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
