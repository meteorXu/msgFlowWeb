import { NextRequest, NextResponse } from "next/server";
import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export const dynamic = "force-dynamic";
const ANALYTICS_CACHE_TTL_SECONDS = 120;

// GET /api/admin/analytics
// Returns aggregated page view + action stats over the last `days` days (default 1).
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
    () => loadAnalytics(days, recentPage),
  );

  return NextResponse.json(payload, {
    headers: { "Cache-Control": "private, max-age=30" },
  });
}

async function loadAnalytics(days: number, recentPage: number) {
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
      COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL) AS page_views,
      COUNT(*) FILTER (WHERE "eventType" = 'action') AS actions,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dwell_ms
    FROM "PageEvent"
    WHERE "createdAt" >= ${since}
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
    WHERE "createdAt" >= ${since}
    GROUP BY "path"
    ORDER BY total_dur_ms DESC, actions DESC, visits DESC, last_seen_at DESC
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
      COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL) AS page_views,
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

  const deviceDistributionPromise = prisma.$queryRaw<
    {
      device_type: string;
      os: string;
      browser: string;
      unique_users: bigint;
      total_events: bigint;
      visits: bigint;
      actions: bigint;
      total_dur_ms: bigint | null;
    }[]
  >`
    SELECT
      COALESCE(NULLIF("meta"::jsonb ->> 'deviceType', ''), 'unknown') AS device_type,
      COALESCE(NULLIF("meta"::jsonb ->> 'os', ''), 'unknown') AS os,
      COALESCE(NULLIF("meta"::jsonb ->> 'browser', ''), 'unknown') AS browser,
      COUNT(DISTINCT "userId")::bigint AS unique_users,
      COUNT(*)::bigint AS total_events,
      COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL)::bigint AS visits,
      COUNT(*) FILTER (WHERE "eventType" = 'action')::bigint AS actions,
      COALESCE(SUM("durationMs") FILTER (
        WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
      ), 0)::bigint AS total_dur_ms
    FROM "PageEvent"
    WHERE "createdAt" >= ${since} AND "meta" IS NOT NULL
    GROUP BY 1, 2, 3
    ORDER BY total_events DESC
    LIMIT 20
  `;

  const deviceInterestPathsPromise = prisma.$queryRaw<
    {
      device_type: string;
      path: string;
      visits: bigint;
      actions: bigint;
      total_dur_ms: bigint | null;
    }[]
  >`
    WITH path_stats AS (
      SELECT
        COALESCE(NULLIF("meta"::jsonb ->> 'deviceType', ''), 'unknown') AS device_type,
        "path",
        COUNT(*) FILTER (WHERE "eventType" = 'page_view' AND "durationMs" IS NULL)::bigint AS visits,
        COUNT(*) FILTER (WHERE "eventType" = 'action')::bigint AS actions,
        COALESCE(SUM("durationMs") FILTER (
          WHERE "eventType" = 'page_view' AND "durationMs" IS NOT NULL
        ), 0)::bigint AS total_dur_ms,
        MAX("createdAt") AS last_seen_at
      FROM "PageEvent"
      WHERE "createdAt" >= ${since} AND "meta" IS NOT NULL
      GROUP BY 1, 2
    ),
    ranked AS (
      SELECT
        *,
        ROW_NUMBER() OVER (
          PARTITION BY device_type
          ORDER BY total_dur_ms DESC, actions DESC, visits DESC, last_seen_at DESC
        ) AS row_num
      FROM path_stats
    )
    SELECT device_type, "path", visits, actions, total_dur_ms
    FROM ranked
    WHERE row_num <= 5
    ORDER BY device_type ASC, row_num ASC
  `;

  const zhibojianChannelStatsPromise = prisma.$queryRaw<
    {
      channel_id: string;
      channel_name: string | null;
      opens: bigint;
      dwell_ms: bigint | null;
      last_seen_at: Date;
    }[]
  >`
    SELECT
      "meta"::jsonb ->> 'channelId' AS channel_id,
      NULLIF(MAX("meta"::jsonb ->> 'channelName'), '') AS channel_name,
      COUNT(*) FILTER (
        WHERE "eventType" = 'action'
          AND ("meta"::jsonb ->> 'name') IN ('open_channel', 'open_channel_from_link')
      )::bigint AS opens,
      COALESCE(SUM((("meta"::jsonb ->> 'dwellMs')::numeric)) FILTER (
        WHERE "eventType" = 'action' AND ("meta"::jsonb ->> 'name') = 'channel_dwell'
      ), 0)::bigint AS dwell_ms,
      MAX("createdAt") AS last_seen_at
    FROM "PageEvent"
    WHERE "createdAt" >= ${since}
      AND "path" LIKE '/zhibojian%'
      AND "meta" IS NOT NULL
      AND ("meta"::jsonb ? 'channelId')
    GROUP BY 1
    ORDER BY dwell_ms DESC, opens DESC, last_seen_at DESC
    LIMIT 30
  `;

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
      visit_count: bigint;
      action_count: bigint;
      event_count: bigint;
      active_days: bigint;
      first_seen_at: Date;
      last_seen_at: Date;
      favorite_path: string | null;
      favorite_path_dur_ms: bigint | null;
      favorite_path_visits: bigint | null;
      favorite_path_actions: bigint | null;
    }[]
  >`
    WITH user_summary AS (
      SELECT
        pe."userId",
        u.email,
        u.name AS username,
        COALESCE(SUM(pe."durationMs") FILTER (
          WHERE pe."eventType" = 'page_view' AND pe."durationMs" IS NOT NULL
        ), 0)::bigint AS total_dur_ms,
        COUNT(*) FILTER (
          WHERE pe."eventType" = 'page_view' AND pe."durationMs" IS NULL
        )::bigint AS visit_count,
        COUNT(*) FILTER (WHERE pe."eventType" = 'action')::bigint AS action_count,
        COUNT(*)::bigint AS event_count,
        COUNT(DISTINCT date_trunc('day', pe."createdAt"))::bigint AS active_days,
        MIN(pe."createdAt") AS first_seen_at,
        MAX(pe."createdAt") AS last_seen_at
      FROM "PageEvent" pe
      JOIN "User" u ON u.id = pe."userId"
      WHERE pe."createdAt" >= ${since}
      GROUP BY pe."userId", u.email, u.name
    ),
    path_stats AS (
      SELECT
        pe."userId",
        pe."path",
        COALESCE(SUM(pe."durationMs") FILTER (
          WHERE pe."eventType" = 'page_view' AND pe."durationMs" IS NOT NULL
        ), 0)::bigint AS total_dur_ms,
        COUNT(*) FILTER (
          WHERE pe."eventType" = 'page_view' AND pe."durationMs" IS NULL
        )::bigint AS visit_count,
        COUNT(*) FILTER (WHERE pe."eventType" = 'action')::bigint AS action_count,
        MAX(pe."createdAt") AS last_seen_at
      FROM "PageEvent" pe
      WHERE pe."createdAt" >= ${since}
      GROUP BY pe."userId", pe."path"
    ),
    favorite_paths AS (
      SELECT DISTINCT ON ("userId")
        "userId",
        "path",
        total_dur_ms,
        visit_count,
        action_count
      FROM path_stats
      ORDER BY "userId", total_dur_ms DESC, action_count DESC, visit_count DESC, last_seen_at DESC
    )
    SELECT
      us."userId",
      us.email,
      us.username,
      us.total_dur_ms,
      us.visit_count,
      us.action_count,
      us.event_count,
      us.active_days,
      us.first_seen_at,
      us.last_seen_at,
      fp."path" AS favorite_path,
      fp.total_dur_ms AS favorite_path_dur_ms,
      fp.visit_count AS favorite_path_visits,
      fp.action_count AS favorite_path_actions
    FROM user_summary us
    LEFT JOIN favorite_paths fp ON fp."userId" = us."userId"
    ORDER BY us.total_dur_ms DESC, us.action_count DESC, us.visit_count DESC, us.last_seen_at DESC
    LIMIT 30
  `;

  const [
    [summary],
    topPaths,
    daily,
    actionBreakdown,
    deviceDistribution,
    deviceInterestPaths,
    zhibojianChannelStats,
    recent,
    recentTotal,
    dwell,
  ] =
    await Promise.all([
      summaryPromise,
      topPathsPromise,
      dailyPromise,
      actionBreakdownPromise,
      deviceDistributionPromise,
      deviceInterestPathsPromise,
      zhibojianChannelStatsPromise,
      recentPromise,
      recentTotalPromise,
      dwellPromise,
    ]);

  return {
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
      views: Number(p.visits),
      actions: Number(p.actions),
      totalDurMs: Number(p.total_dur_ms ?? 0),
      avgDurMs:
        Number(p.duration_samples) > 0
          ? Math.round(Number(p.total_dur_ms ?? 0) / Number(p.duration_samples))
          : 0,
      lastSeenAt: p.last_seen_at.toISOString(),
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
    deviceDistribution: deviceDistribution.map((item) => ({
      deviceType: item.device_type,
      os: item.os,
      browser: item.browser,
      uniqueUsers: Number(item.unique_users),
      totalEvents: Number(item.total_events),
      views: Number(item.visits),
      actions: Number(item.actions),
      totalDurMs: Number(item.total_dur_ms ?? 0),
    })),
    deviceInterestPaths: deviceInterestPaths.map((item) => ({
      deviceType: item.device_type,
      path: item.path,
      views: Number(item.visits),
      actions: Number(item.actions),
      totalDurMs: Number(item.total_dur_ms ?? 0),
    })),
    zhibojianChannelStats: zhibojianChannelStats.map((item) => ({
      channelId: item.channel_id,
      channelName: item.channel_name ?? item.channel_id,
      opens: Number(item.opens),
      totalDurMs: Number(item.dwell_ms ?? 0),
      lastSeenAt: item.last_seen_at.toISOString(),
    })),
    dwell: dwell.map((d) => ({
      userId: d.userId,
      email: d.email,
      username: d.username,
      totalDurMs: Number(d.total_dur_ms),
      viewCount: Number(d.visit_count),
      actionCount: Number(d.action_count),
      eventCount: Number(d.event_count),
      activeDays: Number(d.active_days),
      firstSeenAt: d.first_seen_at.toISOString(),
      lastSeenAt: d.last_seen_at.toISOString(),
      lifecycleStage: lifecycleStage({
        firstSeenAt: d.first_seen_at,
        totalDurMs: Number(d.total_dur_ms),
        visitCount: Number(d.visit_count),
        actionCount: Number(d.action_count),
        activeDays: Number(d.active_days),
        since,
      }),
      favoritePath: d.favorite_path
        ? {
            path: d.favorite_path,
            totalDurMs: Number(d.favorite_path_dur_ms ?? 0),
            views: Number(d.favorite_path_visits ?? 0),
            actions: Number(d.favorite_path_actions ?? 0),
          }
        : null,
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
  };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function lifecycleStage(input: {
  firstSeenAt: Date;
  totalDurMs: number;
  visitCount: number;
  actionCount: number;
  activeDays: number;
  since: Date;
}): "new" | "returning" | "engaged" | "deep" {
  if (input.totalDurMs >= 30 * 60_000 || input.actionCount >= 20 || input.activeDays >= 7) return "deep";
  if (input.totalDurMs >= 10 * 60_000 || input.actionCount >= 5 || input.visitCount >= 10) return "engaged";
  if (input.firstSeenAt.getTime() >= input.since.getTime()) return "new";
  return "returning";
}
