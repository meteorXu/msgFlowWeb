import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { paperNumber } from "@/lib/paper-number";

export const PAPER_SCOREBOARD_CACHE_KEY = "api:paper:scoreboard:v1";
export const PAPER_SCOREBOARD_CACHE_TTL_SECONDS = 60;
export const PAPER_SCOREBOARD_WINDOWS = [30, 90] as const;

export interface PaperScoreboardWindow {
  windowDays: number;
  trades: number;
  wins: number;
  winRate: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  maxDrawdown: number | null;
  totalPnl: number;
  orphanSells: number;
  rankable: boolean;
  rank: number | null;
  updatedAt: string | null;
}

export interface PaperScoreboardRow {
  channelId: string;
  name: string;
  icon: string | null;
  windows: PaperScoreboardWindow[];
}

export interface PaperScoreRowInput {
  channelId: string;
  windowDays: number;
  trades: number;
  wins: number;
  winRate: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  maxDrawdown: number | null;
  totalPnl: number | null;
  orphanSells: number;
  rankable: boolean;
  updatedAt: Date;
}

export interface PaperChannelInput {
  id: string;
  name: string;
  icon: string | null;
}

function emptyWindow(windowDays: number): PaperScoreboardWindow {
  return {
    windowDays,
    trades: 0,
    wins: 0,
    winRate: null,
    profitFactor: null,
    expectancy: null,
    maxDrawdown: null,
    totalPnl: 0,
    orphanSells: 0,
    rankable: false,
    rank: null,
    updatedAt: null,
  };
}

/**
 * Rank only rankable rows, by realised P&L. Ties fall back to channelId so
 * two identical runs cannot swap the order and flicker the leaderboard.
 */
export function assignRanks(
  rows: ReadonlyArray<{ channelId: string; windowDays: number; rankable: boolean; totalPnl: number }>,
): Map<string, number> {
  const ranks = new Map<string, number>();
  for (const windowDays of PAPER_SCOREBOARD_WINDOWS) {
    const eligible = rows
      .filter((row) => row.windowDays === windowDays && row.rankable)
      .sort((a, b) => {
        if (b.totalPnl !== a.totalPnl) return b.totalPnl - a.totalPnl;
        return a.channelId.localeCompare(b.channelId);
      });
    eligible.forEach((row, index) => {
      ranks.set(`${row.channelId}|${windowDays}`, index + 1);
    });
  }
  return ranks;
}

export function buildScoreboardRows(
  channels: readonly PaperChannelInput[],
  scores: readonly PaperScoreRowInput[],
): PaperScoreboardRow[] {
  const ranks = assignRanks(
    scores.map((score) => ({
      channelId: score.channelId,
      windowDays: score.windowDays,
      rankable: score.rankable,
      totalPnl: score.totalPnl ?? 0,
    })),
  );

  return channels.map((channel) => {
    const windows = PAPER_SCOREBOARD_WINDOWS.map((windowDays) => {
      const score = scores.find(
        (row) => row.channelId === channel.id && row.windowDays === windowDays,
      );
      if (!score) return emptyWindow(windowDays);
      return {
        windowDays,
        trades: score.trades,
        wins: score.wins,
        winRate: score.winRate,
        profitFactor: score.profitFactor,
        expectancy: score.expectancy,
        maxDrawdown: score.maxDrawdown,
        totalPnl: score.totalPnl ?? 0,
        orphanSells: score.orphanSells,
        rankable: score.rankable,
        rank: ranks.get(`${channel.id}|${windowDays}`) ?? null,
        updatedAt: score.updatedAt.toISOString(),
      };
    });
    return {
      channelId: channel.id,
      name: channel.name,
      icon: channel.icon,
      windows,
    };
  });
}

export async function loadPaperScoreboard(channelId?: string): Promise<PaperScoreboardRow[]> {
  const cacheKey = channelId
    ? `${PAPER_SCOREBOARD_CACHE_KEY}:${channelId}`
    : PAPER_SCOREBOARD_CACHE_KEY;
  return cachedJson(cacheKey, PAPER_SCOREBOARD_CACHE_TTL_SECONDS, async () => {
    const channels = await prisma.channel.findMany({
      where: {
        isActive: true,
        isListed: true,
        category: null,
        ...(channelId ? { id: channelId } : {}),
      },
      select: { id: true, name: true, icon: true },
      orderBy: { weight: "desc" },
    });
    if (channels.length === 0) return [];

    const scores = await prisma.paperScore.findMany({
      where: {
        channelId: { in: channels.map((channel) => channel.id) },
        windowDays: { in: [...PAPER_SCOREBOARD_WINDOWS] },
      },
    });
    return buildScoreboardRows(
      channels,
      scores.map((score) => ({ ...score, totalPnl: paperNumber(score.totalPnl) })),
    );
  });
}

/** Rounded percentages for display; null stays null instead of becoming 0%. */
export function formatWinRate(winRate: number | null): string | null {
  if (winRate == null || !Number.isFinite(winRate)) return null;
  return `${(winRate * 100).toFixed(1)}%`;
}
