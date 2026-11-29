import { Prisma } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadChannelAccess } from "@/lib/channel-message-service";
import { prisma } from "@/lib/db";
import {
  decodePaperPerformanceCursor,
  encodePaperPerformanceCursor,
  normalizePaperPerformanceParams,
  paperPerformanceCutoff,
  paperPositionReturnRate,
  paperPositionUnrealizedPnl,
  paperTradeReturnRate,
  scoreWindowForDays,
  summarizePaperPositionEntries,
  type PaperPerformanceResponse,
} from "@/lib/paper-performance";
import { loadPaperScoreboard } from "@/lib/paper-scoreboard";

export const dynamic = "force-dynamic";

const POSITION_LIMIT = 50;

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const channelId = (await params).channelId?.trim();
  if (!channelId) {
    return NextResponse.json(
      { error: "Missing channelId" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  try {
    const access = await loadChannelAccess(session.user.id, channelId, session.user.isVip);
    if (!access?.allowed) {
      return NextResponse.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }
  } catch (error) {
    console.error("Failed to verify paper performance access:", error);
    return NextResponse.json(
      { error: "Failed to verify channel access" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const query = normalizePaperPerformanceParams(req.nextUrl.searchParams);
  const cursor = query.cursor ? decodePaperPerformanceCursor(query.cursor) : null;
  if (query.cursor && !cursor) {
    return NextResponse.json(
      { error: "Invalid cursor" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }

  try {
    const scoreboard = await loadPaperScoreboard(channelId);
    const channel = scoreboard[0];
    const score = channel ? scoreWindowForDays(channel.windows, query.days) : null;
    if (!channel || !score) {
      return NextResponse.json(
        { error: "Channel not found" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const asOf = score.updatedAt ? new Date(score.updatedAt) : new Date();
    if (Number.isNaN(asOf.getTime())) {
      return NextResponse.json(
        { error: "Invalid score timestamp" },
        { status: 500, headers: { "Cache-Control": "private, no-store" } },
      );
    }
    const cutoff = paperPerformanceCutoff(asOf, query.days);
    const where: Prisma.PaperTradeWhereInput = {
      channelId,
      exitAt: { gte: cutoff },
      ...(cursor
        ? {
            OR: [
              { exitAt: { lt: cursor.exitAt } },
              { exitAt: cursor.exitAt, id: { lt: cursor.id } },
            ],
          }
        : {}),
    };
    const windowWhere: Prisma.PaperTradeWhereInput = {
      channelId,
      exitAt: { gte: cutoff },
    };

    const [
      totals,
      wins,
      largestWin,
      largestLoss,
      filledOrders,
      rejectedOrders,
      rows,
      positions,
      lots,
    ] = await Promise.all([
      prisma.paperTrade.aggregate({
        where: windowWhere,
        _count: { _all: true },
        _sum: { grossPnl: true, buyFee: true, sellFee: true, pnl: true },
        _avg: { pnl: true },
      }),
      prisma.paperTrade.count({ where: { ...windowWhere, pnl: { gt: 0 } } }),
      prisma.paperTrade.aggregate({ where: { ...windowWhere, pnl: { gt: 0 } }, _max: { pnl: true } }),
      prisma.paperTrade.aggregate({ where: { ...windowWhere, pnl: { lt: 0 } }, _min: { pnl: true } }),
      prisma.paperOrder.count({
        where: { channelId, status: "filled", fillAt: { gte: cutoff } },
      }),
      prisma.paperOrder.count({
        where: { channelId, status: { not: "filled" }, createdAt: { gte: cutoff } },
      }),
      prisma.paperTrade.findMany({
        where,
        orderBy: [{ exitAt: "desc" }, { id: "desc" }],
        take: query.limit + 1,
        select: {
          id: true,
          code: true,
          name: true,
          qty: true,
          entryPrice: true,
          exitPrice: true,
          grossPnl: true,
          buyFee: true,
          sellFee: true,
          pnl: true,
          entryAt: true,
          exitAt: true,
        },
      }),
      prisma.paperPosition.findMany({
        where: { channelId, qty: { gt: 0 } },
        orderBy: [{ updatedAt: "desc" }, { code: "asc" }],
        take: POSITION_LIMIT,
        select: {
          code: true,
          name: true,
          qty: true,
          avgCost: true,
          lastPrice: true,
          updatedAt: true,
        },
      }),
      prisma.paperLot.findMany({
        where: { channelId, qty: { gt: 0 } },
        orderBy: [{ entryAt: "asc" }, { id: "asc" }],
        select: { code: true, entryAt: true },
      }),
    ]);

    const hasMore = rows.length > query.limit;
    const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
    const tradeCount = totals._count._all;
    const totalBuyFees = totals._sum.buyFee ?? 0;
    const totalSellFees = totals._sum.sellFee ?? 0;
    const entryTimings = summarizePaperPositionEntries(lots);
    const response: PaperPerformanceResponse = {
      channelId,
      channelName: channel.name,
      summary: {
        windowDays: query.days,
        trades: tradeCount,
        wins,
        winRate: tradeCount > 0 ? wins / tradeCount : null,
        totalGrossPnl: totals._sum.grossPnl ?? 0,
        totalBuyFees,
        totalSellFees,
        totalFees: totalBuyFees + totalSellFees,
        totalPnl: totals._sum.pnl ?? 0,
        averagePnl: totals._avg.pnl ?? null,
        largestWin: largestWin._max.pnl ?? null,
        largestLoss: largestLoss._min.pnl ?? null,
        profitFactor: score.profitFactor,
        expectancy: score.expectancy,
        maxDrawdown: score.maxDrawdown,
        orphanSells: score.orphanSells,
        filledOrders,
        rejectedOrders,
        rankable: score.rankable,
        rank: score.rank,
        updatedAt: score.updatedAt,
      },
      trades: pageRows.map((trade) => ({
        ...trade,
        returnRate: paperTradeReturnRate(trade.entryPrice, trade.qty, trade.buyFee, trade.pnl),
        entryAt: trade.entryAt.toISOString(),
        exitAt: trade.exitAt.toISOString(),
      })),
      openPositions: positions.map((position) => ({
        ...position,
        unrealizedPnl: paperPositionUnrealizedPnl(position.qty, position.avgCost, position.lastPrice),
        returnRate: paperPositionReturnRate(position.avgCost, position.lastPrice),
        openedAt: entryTimings.get(position.code)?.openedAt.toISOString() ?? null,
        lastEntryAt: entryTimings.get(position.code)?.lastEntryAt.toISOString() ?? null,
        entryBatches: entryTimings.get(position.code)?.entryBatches ?? 0,
        updatedAt: position.updatedAt.toISOString(),
      })),
      nextCursor:
        hasMore && pageRows.length > 0
          ? encodePaperPerformanceCursor({
              exitAt: pageRows[pageRows.length - 1]!.exitAt,
              id: pageRows[pageRows.length - 1]!.id,
            })
          : null,
      hasMore,
    };

    return NextResponse.json(response, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Failed to load paper performance:", error);
    return NextResponse.json(
      { error: "Failed to load paper performance" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
