import type { PaperDailyLeaderboardRow } from "@/lib/paper-daily-leaderboard";

/**
 * The columns of the recap leaderboard a reader can sort by. They are the
 * three numbers on the board; the channel is the row identity, not a key.
 */
export type PaperLeaderboardSortKey = "dayPnl" | "monthPnl" | "cumPnl";

export type PaperLeaderboardSortDirection = "asc" | "desc";

export interface PaperLeaderboardSort {
  key: PaperLeaderboardSortKey;
  direction: PaperLeaderboardSortDirection;
}

/** The board opens on the profit of the day, largest first. */
export const DEFAULT_PAPER_LEADERBOARD_SORT: PaperLeaderboardSort = {
  key: "dayPnl",
  direction: "desc",
};

/**
 * A click on a new column opens that column in descending order; a second
 * click on the active column reverses it. This keeps the first action useful
 * for the reader ("show me the biggest number") while still allowing the
 * opposite direction.
 */
export function nextPaperLeaderboardSort(
  current: PaperLeaderboardSort,
  key: PaperLeaderboardSortKey,
): PaperLeaderboardSort {
  if (current.key !== key) return { key, direction: "desc" };
  return {
    key,
    direction: current.direction === "desc" ? "asc" : "desc",
  };
}

/**
 * Sort the rows without mutating the response. The channel id is the final
 * tie-breaker so equal PnL values keep a stable order.
 */
export function sortPaperLeaderboardRows(
  rows: readonly PaperDailyLeaderboardRow[],
  key: PaperLeaderboardSortKey,
  direction: PaperLeaderboardSortDirection,
): PaperDailyLeaderboardRow[] {
  const factor = direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => {
    const left = a[key];
    const right = b[key];
    if (left !== right) return (left - right) * factor;
    return a.channelId.localeCompare(b.channelId);
  });
}
