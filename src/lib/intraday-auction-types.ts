import type { AuctionBenchmarkRow } from "@/lib/market-data";

/**
 * The auction wind vane of one trading day.
 *
 * It is market data (not a channel fact), so it sits outside the
 * subscription scope: every reader of the intraday page sees the same list.
 */
export interface IntradayAuctionSnapshot {
  tradingDay: string;
  rows: AuctionBenchmarkRow[];
  source: "hithink";
  updatedAt: string;
}
