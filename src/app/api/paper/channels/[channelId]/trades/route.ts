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
  summarizeUnfilledSellIntents,
  type PaperPerformanceResponse,
} from "@/lib/paper-performance";
import type { PaperConfirmedSignal, PaperHoldingsSnapshotView } from "@/lib/paper-performance";
import {
  paperNumber,
  paperNumberOrZero,
  paperNumberRequired,
} from "@/lib/paper-number";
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
    const totalBuyFees = paperNumberOrZero(totals._sum.buyFee);
    const totalSellFees = paperNumberOrZero(totals._sum.sellFee);
    const entryTimings = summarizePaperPositionEntries(lots);
    const openPositionCodes = positions.map((position) => position.code);
    const openPositionOpenedAt = new Map(
      openPositionCodes.map((code) => [code, entryTimings.get(code)?.openedAt ?? null]),
    );
    const unfilledSellOrderRows = openPositionCodes.length
      ? await prisma.paperOrder.findMany({
          where: {
            channelId,
            code: { in: openPositionCodes },
            side: "sell",
            status: { not: "filled" },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            code: true,
            name: true,
            side: true,
            status: true,
            rejectReason: true,
            createdAt: true,
            anchorAt: true,
          },
        })
      : [];
    const unfilledSellIntents = summarizeUnfilledSellIntents(
      unfilledSellOrderRows,
      openPositionOpenedAt,
    );
    // Declared holding snapshots and their divergence reports (#55). The desk
    // never rewrites the book silently; the report is shown so an operator can
    // see where the KOL's statement and the desk disagree.
    const snapshotRows = await prisma.paperHoldingsSnapshot.findMany({
      where: { channelId },
      orderBy: { createdAt: "desc" },
      take: 20,
    });
    const holdingsSnapshots: PaperHoldingsSnapshotView[] = snapshotRows.map((row) => {
      const report = JSON.parse(row.reportJson) as {
        toClose?: PaperHoldingsSnapshotView["report"]["toClose"];
        divergeMissing?: PaperHoldingsSnapshotView["report"]["divergeMissing"];
        divergeExtra?: PaperHoldingsSnapshotView["report"]["divergeExtra"];
        matches?: number;
      };
      return {
        id: row.id,
        sessionDate: row.sessionDate,
        policy: row.policy,
        signalAt: row.signalAt ? row.signalAt.toISOString() : null,
        holdings: JSON.parse(row.holdingsJson) as PaperHoldingsSnapshotView["holdings"],
        closed: JSON.parse(row.closedJson) as PaperHoldingsSnapshotView["closed"],
        unresolvedNames: JSON.parse(row.unresolvedJson) as string[],
        appliedCloses: JSON.parse(row.appliedClosesJson) as string[],
        report: {
          toClose: report.toClose ?? [],
          divergeMissing: report.divergeMissing ?? [],
          divergeExtra: report.divergeExtra ?? [],
          matches: report.matches ?? 0,
        },
      };
    });


    // Confirmed trading signals: the durable paper signal rows that earned
    // confirmation (intraday LLM digest or a human buy/sell override). This is
    // the read side of "已确认信号" for the performance page; suspected noise
    // and unconfirmed rule candidates are excluded by the eligibility source.
    const confirmedRows = await prisma.paperSignal.findMany({
      where: {
        channelId,
        eligibilitySource: { in: ["digest_confirmed", "manual_override"] },
      },
      orderBy: [{ signalAt: "desc" }],
      take: 200,
      select: {
        id: true,
        action: true,
        matched: true,
        signalAt: true,
        eligibilitySource: true,
        sourceTable: true,
        sourceId: true,
        messageId: true,
        originalMessageId: true,
      },
    });

    // PaperSignal stores the verdict, not the text; join back to the source
    // message for the content the reader is confirming.
    const messageIds = confirmedRows.map((row) => row.messageId).filter((v): v is string => Boolean(v));
    const historyIds = confirmedRows.map((row) => row.originalMessageId).filter((v): v is string => Boolean(v));
    const [messages, historyMessages, overrideRows] = await Promise.all([
      messageIds.length
        ? prisma.message.findMany({ where: { id: { in: messageIds } }, select: { id: true, content: true } })
        : Promise.resolve([]),
      historyIds.length
        ? prisma.messageHistory.findMany({ where: { originalMessageId: { in: historyIds } }, select: { originalMessageId: true, content: true } })
        : Promise.resolve([]),
      confirmedRows.length
        ? prisma.signalOverride.findMany({
            where: { messageId: { in: confirmedRows.flatMap((row) => [row.messageId, row.originalMessageId].filter((v): v is string => Boolean(v))) } },
            select: { messageId: true, kind: true },
          })
        : Promise.resolve([]),
    ]);
    const contentByMessageId = new Map(messages.map((row) => [row.id, row.content ?? ""]));
    const contentByHistoryId = new Map(historyMessages.map((row) => [row.originalMessageId, row.content ?? ""]));
    const overrideByMessageId = new Map(overrideRows.map((row) => [row.messageId, row.kind]));

    const confirmedSignals: PaperConfirmedSignal[] = confirmedRows.map((row) => ({
      id: row.id,
      messageId: row.messageId ?? row.originalMessageId ?? row.id,
      side: row.action === "sell" ? "sell" : "buy",
      // The ledger verdict row does not carry the stock identity; the reader
      // sees the source text and the direction, not a guessed ticker.
      code: null,
      name: null,
      content: (row.messageId ? contentByMessageId.get(row.messageId) : contentByHistoryId.get(row.originalMessageId ?? "")) ?? "",
      signalAt: row.signalAt.toISOString(),
      confirmation: row.eligibilitySource === "manual_override" ? "manual_override" : "digest_confirmed",
      override:
        overrideByMessageId.get(row.messageId ?? "") ??
        overrideByMessageId.get(row.originalMessageId ?? "") ??
        null,
    }));

    const response: PaperPerformanceResponse = {
      channelId,
      channelName: channel.name,
      summary: {
        windowDays: query.days,
        trades: tradeCount,
        wins,
        winRate: tradeCount > 0 ? wins / tradeCount : null,
        totalGrossPnl: paperNumberOrZero(totals._sum.grossPnl),
        totalBuyFees,
        totalSellFees,
        totalFees: totalBuyFees + totalSellFees,
        totalPnl: paperNumberOrZero(totals._sum.pnl),
        averagePnl: paperNumber(totals._avg.pnl),
        largestWin: paperNumber(largestWin._max.pnl),
        largestLoss: paperNumber(largestLoss._min.pnl),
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
      trades: pageRows.map((trade) => {
        const entryPrice = paperNumberRequired(trade.entryPrice, "PaperTrade.entryPrice");
        const exitPrice = paperNumberRequired(trade.exitPrice, "PaperTrade.exitPrice");
        const buyFee = paperNumberRequired(trade.buyFee, "PaperTrade.buyFee");
        const pnl = paperNumberRequired(trade.pnl, "PaperTrade.pnl");
        return {
          id: trade.id,
          code: trade.code,
          name: trade.name,
          qty: trade.qty,
          entryPrice,
          exitPrice,
          grossPnl: paperNumberRequired(trade.grossPnl, "PaperTrade.grossPnl"),
          buyFee,
          sellFee: paperNumberRequired(trade.sellFee, "PaperTrade.sellFee"),
          pnl,
          returnRate: paperTradeReturnRate(entryPrice, trade.qty, buyFee, pnl),
          entryAt: trade.entryAt.toISOString(),
          exitAt: trade.exitAt.toISOString(),
        };
      }),
      openPositions: positions.map((position) => {
        const avgCost = paperNumberRequired(position.avgCost, "PaperPosition.avgCost");
        const lastPrice = paperNumber(position.lastPrice);
        return {
          code: position.code,
          name: position.name,
          qty: position.qty,
          avgCost,
          lastPrice,
          unrealizedPnl: paperPositionUnrealizedPnl(position.qty, avgCost, lastPrice),
          returnRate: paperPositionReturnRate(avgCost, lastPrice),
          openedAt: entryTimings.get(position.code)?.openedAt.toISOString() ?? null,
          lastEntryAt: entryTimings.get(position.code)?.lastEntryAt.toISOString() ?? null,
          entryBatches: entryTimings.get(position.code)?.entryBatches ?? 0,
          updatedAt: position.updatedAt.toISOString(),
        };
      }),
      unfilledSellIntents,
      holdingsSnapshots,
      confirmedSignals,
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
