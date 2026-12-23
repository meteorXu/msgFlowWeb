import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/db";

/**
 * The leaderboard of the simulation for one trading day.
 *
 * The recap answers "what did the market do today". This answers "who made
 * money today" - the channels that traded in the simulation, ranked by the
 * profit of that day.
 *
 * The number is not computed here: the paper desk writes the value of the
 * account of every channel at the end of every trading day (`PaperNav`), and
 * the orders of the day say who actually traded. Reading both is a question
 * for the database, not for this page.
 */
export interface PaperDailyLeaderboardRow {
  rank: number;
  channelId: string;
  name: string;
  icon: string | null;
  /** The profit of that day. */
  dayPnl: number;
  /** The profit of the month through that day. */
  monthPnl: number;
  /** The profit since the simulation started. */
  cumPnl: number;
  totalValue: number;
  positionCount: number;
  /** The filled orders of that day. */
  trades: number;
  /** The buys and the sells of that day. */
  buys: number;
  sells: number;
  /**
   * Why the channel is on the board: "trade" when it filled an order today,
   * "holding" when it holds a position but filled nothing today, "history"
   * when it has traded before but is flat today. The board is a cumulative
   * P&L comparison of every channel that ever traded, so a channel that fully
   * closed its book keeps its place - its day and cumulative P&L still carry
   * comparison value. A channel that never traded at all stays off the board.
   */
  listedFor?: "trade" | "holding" | "history";
  /**
   * True when today's NAV row is missing and the most recent historical NAV
   * is used instead. Day P&L is then zero (there is no today mark) rather than
   * pretending the old day's result happened today.
   */
  carriedForward?: boolean;
}

export interface PaperDailyLeaderboard {
  tradingDate: string;
  rows: PaperDailyLeaderboardRow[];
  /** Every channel that traded that day, before the cut. */
  totalChannels: number;
}

function toNumber(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function monthStartOf(tradingDate: string): string {
  return `${tradingDate.slice(0, 4)}-${tradingDate.slice(5, 7)}-01`;
}

export function buildPaperDailyLeaderboard(input: {
  tradingDate: string;
  navRows: Array<{
    channelId: string;
    dayPnl: unknown;
    cumPnl: unknown;
    totalValue: unknown;
    positionCount: number;
    /** Set by loadPaperDailyLeaderboard for fallback rows without today's NAV. */
    carriedForward?: boolean;
  }>;
  previousMonthTotalValues?: ReadonlyMap<string, unknown>;
  tradeRows: Array<{ channelId: string; side: string; count: number }>;
  /**
   * The channels that filled at least one order before today. A channel on
   * this list stays on the board even when it is flat today, because its
   * realized P&L is what the board compares. Channels absent from this list
   * and with no trade today are the never-traded accounts the board drops.
   */
  everTradedChannelIds?: ReadonlySet<string>;
  channelNames: Map<string, { name: string; icon: string | null }>;
  limit: number;
}): PaperDailyLeaderboard {
  const tradesByChannel = new Map<string, { buys: number; sells: number; trades: number }>();
  for (const row of input.tradeRows) {
    const current = tradesByChannel.get(row.channelId) ?? { buys: 0, sells: 0, trades: 0 };
    if (row.side === "buy") current.buys += row.count;
    else if (row.side === "sell") current.sells += row.count;
    current.trades += row.count;
    tradesByChannel.set(row.channelId, current);
  }

  const rows: PaperDailyLeaderboardRow[] = [];
  const seenChannelIds = new Set<string>();
  for (const nav of input.navRows) {
    // Today's real NAV wins over a carried-forward row for the same channel.
    if (seenChannelIds.has(nav.channelId)) continue;
    seenChannelIds.add(nav.channelId);
    const trades = tradesByChannel.get(nav.channelId);
    // A channel belongs on the board when it traded today OR when it has
    // ever traded. The board compares the realized P&L of every channel that
    // ever filled an order, so a channel that fully closed its book keeps its
    // place; a channel that never traded at all (no fill before, no fill
    // today) is dropped even though the desk still writes a nav row for it.
    const traded = Boolean(trades && trades.trades > 0);
    const everTraded = input.everTradedChannelIds?.has(nav.channelId) ?? false;
    if (!traded && !everTraded) continue;
    const channel = input.channelNames.get(nav.channelId);
    const totalValue = toNumber(nav.totalValue);
    const previousMonthTotalValue = input.previousMonthTotalValues?.get(nav.channelId);
    const monthPnl =
      previousMonthTotalValue === undefined
        ? toNumber(nav.cumPnl)
        : totalValue - toNumber(previousMonthTotalValue);
    const carriedForward = nav.carriedForward === true;
    rows.push({
      rank: 0,
      channelId: nav.channelId,
      name: channel?.name ?? nav.channelId,
      icon: channel?.icon ?? null,
      dayPnl: carriedForward ? 0 : toNumber(nav.dayPnl),
      monthPnl,
      cumPnl: toNumber(nav.cumPnl),
      totalValue,
      positionCount: nav.positionCount,
      trades: trades?.trades ?? 0,
      buys: trades?.buys ?? 0,
      sells: trades?.sells ?? 0,
      listedFor: traded ? "trade" : nav.positionCount > 0 ? "holding" : "history",
      ...(carriedForward ? { carriedForward: true } : {}),
    });
  }

  // The profit of the day decides the order; the cumulative profit breaks a
  // tie, the channel id breaks the rest so the board never flickers.
  rows.sort((a, b) => {
    if (b.dayPnl !== a.dayPnl) return b.dayPnl - a.dayPnl;
    if (b.cumPnl !== a.cumPnl) return b.cumPnl - a.cumPnl;
    return a.channelId.localeCompare(b.channelId);
  });
  rows.forEach((row, index) => {
    row.rank = index + 1;
  });

  return {
    tradingDate: input.tradingDate,
    rows: rows.slice(0, Math.max(1, input.limit)),
    totalChannels: rows.length,
  };
}

/**
 * The safety net of the read path. The board lists every channel that traded
 * that day; this only keeps a runaway day from answering with thousands of
 * rows.
 */
export const PAPER_DAILY_LEADERBOARD_MAX_ROWS = 500;

export async function loadPaperDailyLeaderboard(
  tradingDate: string,
  limit = PAPER_DAILY_LEADERBOARD_MAX_ROWS,
): Promise<PaperDailyLeaderboard> {
  const [navRows, previousMonthNavRows, tradeRows, everTradedRows, channels] = await Promise.all([
    prisma.paperNav.findMany({
      where: { tradingDate },
      select: {
        channelId: true,
        dayPnl: true,
        cumPnl: true,
        totalValue: true,
        positionCount: true,
      },
    }),
    prisma.$queryRaw<Array<{ channelId: string; totalValue: unknown }>>`
      SELECT DISTINCT ON ("channelId") "channelId", "totalValue"
      FROM "PaperNav"
      WHERE "tradingDate" < ${monthStartOf(tradingDate)}
      ORDER BY "channelId", "tradingDate" DESC
    `,
    prisma.paperOrder.groupBy({
      by: ["channelId", "side"],
      where: { tradingDate, status: "filled" },
      _count: { _all: true },
    }),
    // All ever-filled channels, including one that filled today but has no
    // today's NAV row yet. The board is a cumulative comparison, so a channel
    // that ever traded keeps its row; never-traded accounts stay off.
    prisma.paperOrder.findMany({
      where: { status: "filled" },
      select: { channelId: true },
      distinct: ["channelId"],
    }),
    // Names are display-only; include inactive/unlisted channels so a carried
    // historical row never degrades to a raw cuid.
    prisma.channel.findMany({
      select: { id: true, name: true, icon: true },
    }),
  ]);

  // Some ever-traded channels did not receive a fresh NAV row today. Carry
  // their most recent NAV forward so the cumulative board keeps them while
  // never inventing a day P&L (buildPaperDailyLeaderboard forces dayPnl=0 for
  // carried rows). Exclude channels that already have today's NAV.
  const todayNavChannelIds = new Set(navRows.map((row) => row.channelId));
  const carriedChannelIds = everTradedRows
    .map((row) => row.channelId)
    .filter((channelId) => !todayNavChannelIds.has(channelId));
  const carriedNavRows = carriedChannelIds.length > 0
    ? await prisma.$queryRaw<Array<{
        channelId: string;
        dayPnl: unknown;
        cumPnl: unknown;
        totalValue: unknown;
        positionCount: number;
      }>>(Prisma.sql`
        SELECT DISTINCT ON ("channelId")
          "channelId", "dayPnl", "cumPnl", "totalValue", "positionCount"
        FROM "PaperNav"
        WHERE "channelId" IN (${Prisma.join(carriedChannelIds)})
          AND "tradingDate" <= ${tradingDate}
        ORDER BY "channelId", "tradingDate" DESC
      `)
    : [];

  const previousMonthTotalValues = new Map<string, unknown>();
  for (const row of previousMonthNavRows) {
    if (!previousMonthTotalValues.has(row.channelId)) {
      previousMonthTotalValues.set(row.channelId, row.totalValue);
    }
  }

  return buildPaperDailyLeaderboard({
    tradingDate,
    navRows: [
      ...navRows.map((row) => ({
        channelId: row.channelId,
        dayPnl: row.dayPnl,
        cumPnl: row.cumPnl,
        totalValue: row.totalValue,
        positionCount: row.positionCount,
      })),
      ...carriedNavRows.map((row) => ({
        channelId: row.channelId,
        dayPnl: row.dayPnl,
        cumPnl: row.cumPnl,
        totalValue: row.totalValue,
        positionCount: row.positionCount,
        carriedForward: true,
      })),
    ],
    previousMonthTotalValues,
    tradeRows: tradeRows.map((row) => ({
      channelId: row.channelId,
      side: row.side,
      count: row._count._all,
    })),
    everTradedChannelIds: new Set(everTradedRows.map((row) => row.channelId)),
    channelNames: new Map(channels.map((channel) => [channel.id, { name: channel.name, icon: channel.icon }])),
    limit,
  });
}
