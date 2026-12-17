import { prisma } from "@/lib/db";
import { fetchAuctionBenchmark } from "@/lib/market-data";
import type { IntradayAuctionSnapshot } from "@/lib/intraday-auction-types";
import { beijingDateLabel } from "@/lib/session-window";
import {
  fetchRecentTradingDays,
  isTradingDate,
  isValidDateLabel,
} from "@/lib/trading-calendar";

/**
 * The auction benchmark of one trading day, kept once a day.
 *
 * The wind vane is a fact of the opening call auction: it does not change
 * during the session, so every page read is the same list. Fetching it on
 * the page request would spend a rate-limited upstream call per visitor, so
 * the snapshot is written once by the 09:30 cron and read from the database
 * afterwards. It sits outside the subscription scope on purpose: it is
 * market data, not the content of a channel.
 */
export type { IntradayAuctionSnapshot };

const KEY_PREFIX = "intraday_auction:";
const ROW_LIMIT = 20;
/** The archive look-back is 90 days, so that is how long the facts live. */
const RETENTION_DAYS = 90;

export function intradayAuctionKey(tradingDay: string): string {
  return `${KEY_PREFIX}${tradingDay}`;
}

export async function readIntradayAuction(
  tradingDay: string,
): Promise<IntradayAuctionSnapshot | null> {
  if (!isValidDateLabel(tradingDay)) return null;
  const row = await prisma.systemSettings.findUnique({
    where: { key: intradayAuctionKey(tradingDay) },
    select: { value: true },
  });
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as Partial<IntradayAuctionSnapshot> | null;
    if (parsed?.tradingDay !== tradingDay || !Array.isArray(parsed.rows)) return null;
    return {
      tradingDay,
      rows: parsed.rows as IntradayAuctionSnapshot["rows"],
      source: "hithink",
      updatedAt: String(parsed.updatedAt ?? ""),
    };
  } catch {
    return null;
  }
}

function pruneCutoff(tradingDay: string): string {
  const date = new Date(`${tradingDay}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - RETENTION_DAYS);
  return date.toISOString().slice(0, 10);
}

/**
 * Fetch the snapshot if the day has none yet.
 *
 * Idempotent: a day that already has rows is not fetched again unless the
 * caller asks for a correction. An empty answer is not stored, so a failed
 * 09:30 call can be retried by the later slot instead of freezing the day
 * without its facts.
 */
export async function refreshIntradayAuction(
  tradingDay: string,
  opts: { force?: boolean } = {},
): Promise<{ snapshot: IntradayAuctionSnapshot | null; fetched: boolean; reason?: string }> {
  if (!isValidDateLabel(tradingDay)) {
    return { snapshot: null, fetched: false, reason: "invalid_date" };
  }
  if (tradingDay > beijingDateLabel(new Date())) {
    return { snapshot: null, fetched: false, reason: "future_date" };
  }
  const existing = await readIntradayAuction(tradingDay);
  if (existing && existing.rows.length > 0 && !opts.force) {
    return { snapshot: existing, fetched: false, reason: "already_saved" };
  }

  const tradingDays = await fetchRecentTradingDays();
  if (!isTradingDate(tradingDay, tradingDays)) {
    return { snapshot: existing, fetched: false, reason: "non_trading_day" };
  }

  const rows = await fetchAuctionBenchmark(tradingDay);
  if (rows.length === 0) {
    return { snapshot: existing, fetched: false, reason: "no_data" };
  }

  const snapshot: IntradayAuctionSnapshot = {
    tradingDay,
    rows: rows.slice(0, ROW_LIMIT),
    source: "hithink",
    updatedAt: new Date().toISOString(),
  };
  await prisma.systemSettings.upsert({
    where: { key: intradayAuctionKey(tradingDay) },
    update: { value: JSON.stringify(snapshot), description: `盘中竞价风向标 ${tradingDay}` },
    create: {
      key: intradayAuctionKey(tradingDay),
      value: JSON.stringify(snapshot),
      description: `盘中竞价风向标 ${tradingDay}`,
    },
  });
  // Write-time pruning keeps the tiny snapshots bounded without a separate job.
  await prisma.systemSettings
    .deleteMany({
      where: { key: { startsWith: KEY_PREFIX, lt: intradayAuctionKey(pruneCutoff(tradingDay)) } },
    })
    .catch(() => undefined);
  return { snapshot, fetched: true };
}
