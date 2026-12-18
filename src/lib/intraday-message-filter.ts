import type { MovedIntradaySignal } from "@/lib/intraday-signals";

export interface IntradayMovedFilter {
  keyword?: string;
  side?: "all" | "buy" | "sell";
  onlyConfirmed?: boolean;
}

/**
 * The moved block contains plan/review/noise messages, not buy or sell signals.
 * Applying the same visible filters keeps every section on the page in sync.
 */
export function filterMovedIntradayMessages(
  messages: readonly MovedIntradaySignal[],
  { keyword = "", side = "all", onlyConfirmed = false }: IntradayMovedFilter,
): MovedIntradaySignal[] {
  if (side !== "all" || onlyConfirmed) return [];

  const needle = keyword.trim().toLowerCase();
  if (!needle) return [...messages];

  return messages.filter(
    (message) =>
      message.channelName.toLowerCase().includes(needle) ||
      message.content.toLowerCase().includes(needle),
  );
}
