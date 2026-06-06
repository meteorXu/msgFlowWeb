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

  const summaryPromise = prisma.pageEvent.aggregate({
    where: { userId, createdAt: { gte: since } },
    _count: { _all: true },
    _sum: { durationMs: true },
  });

  const topPathsPromise = prisma.pageEvent.groupBy({
    by: ["path"],
    where: { userId, eventType: "page_view", createdAt: { gte: since } },
    _count: { _all: true },
    _sum: { durationMs: true },
    orderBy: { _count: { path: "desc" } },
    take: 20,
  });

  const eventTypesPromise = prisma.pageEvent.groupBy({
    by: ["eventType"],
    where: { userId, createdAt: { gte: since } },
    _count: { _all: true },
    orderBy: { _count: { eventType: "desc" } },
  });

  const [user, events, summary, topPaths, eventTypes] = await Promise.all([
    userPromise,
    eventsPromise,
    summaryPromise,
    topPathsPromise,
    eventTypesPromise,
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
      totalEvents: summary._count._all,
      totalDwellMs: summary._sum.durationMs ?? 0,
      pageViews: eventTypes.find((e) => e.eventType === "page_view")?._count._all ?? 0,
      actions: eventTypes.find((e) => e.eventType === "action")?._count._all ?? 0,
    },
    topPaths: topPaths.map((path) => ({
      path: path.path,
      views: path._count._all,
      totalDurMs: path._sum.durationMs ?? 0,
    })),
    eventTypes: eventTypes.map((type) => ({
      eventType: type.eventType,
      count: type._count._all,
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
