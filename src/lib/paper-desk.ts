import { prisma } from "@/lib/db";
import { stockCandidatesByPrefix } from "@/lib/stock-names";
import { applyCorporateAction, fetchAdjustmentEvents, type AdjustmentEvent } from "@/lib/adjustment-factors";
import { type Prisma } from '@prisma/client';
import {
  INITIAL_CAPITAL,
  PARSER_VERSION,
  buildLedger,
  collectTradeLegs,
  loadEligibleChannelIds,
  paperRejectionKey,
  pickLatestBarAtOrBefore,
  planFill,
  scoreClosedTrades,
  type ClosedTrade,
  type LedgerEntry,
  type MinuteBar,
  type OrderSide,
  type OrderStatus,
  type PaperTradeLeg,
  type PaperTradeLegDependencies,
  type PaperLoadStats,
  type PaperRejectedIntent,
} from "@/lib/paper-trading";
import { persistHoldingsSnapshots } from "@/lib/paper-holdings-persist";
import {
  beijingDateLabel,
  beijingMinuteLabel,
  fetchDailyBars,
  fetchDailyClose,
  fetchOneMinuteBars,
  fetchLatestIntradayPrice,
  fetchPrevClose,
  isQuoteSourceUnavailableError,
  type DailyBar,
  type QuoteSource,
} from "@/lib/paper-market";

/**
 * Paper-trading desk: replay ledger-approved legs into deterministic fills,
 * positions, a daily NAV series and a public scorecard.
 *
 * Invariants:
 *   1. A fill uses the opening of the latest trustworthy 1-minute bar at or
 *      before the signal minute. The bar open is observable when that minute
 *      starts, so the signal minute may be used without looking ahead. We
 *      record the signal arrival time separately from the bar timestamp.
 *   2. There is no coarser-bar or daily-close fallback. When no trustworthy
 *      one-minute bar is observable at or before the signal, the order is
 *      rejected as unverifiable.
 *   3. The configured replay window (90 days by default) is rebuilt from the
 *      initial capital. Re-running is idempotent and does not depend on
 *      previous incremental state.
 */

export interface PaperMarketProvider {
  bars(code: string, startDate: string, endDate: string): Promise<MinuteBar[]>;
  prevClose(code: string, beforeDate: string): Promise<number | null>;
  dailyClose(code: string, date: string): Promise<number | null>;
  latestPrice?(code: string): Promise<number | null>;
  /**
   * The daily series of one code. Optional: a provider without it falls back
   * to the per-day close, which stays correct but refetches the same range
   * for every day of the same code.
   */
  series?(code: string, startDate: string, endDate: string): Promise<DailyBar[]>;
}

export const defaultMarketProvider: PaperMarketProvider = {
  bars: fetchOneMinuteBars,
  prevClose: fetchPrevClose,
  dailyClose: fetchDailyClose,
  latestPrice: fetchLatestIntradayPrice,
  series: fetchDailyBars,
};

export const PAPER_SCORE_WINDOWS = [30, 90] as const;
export const PAPER_BACKFILL_DAYS = 90;

// A full channel replay writes its complete ledger in one transaction. Large
// channels can contain thousands of audit rows; the NAV series is written in
// one batch, while this budget leaves room for the remaining idempotent upserts.
export const PAPER_PERSIST_TRANSACTION_TIMEOUT_MS = 300_000;
export const PAPER_PERSIST_TRANSACTION_MAX_WAIT_MS = 30_000;
/**
 * Full rebuilds insert derived audit rows that were just deleted in the same
 * transaction. A bounded createMany replaces thousands of per-row upserts while
 * staying well below PostgreSQL's bind-parameter ceiling.
 */
export const PAPER_REBUILD_INSERT_BATCH_SIZE = 500;
export const PAPER_MARKET_SEMANTICS = "signal_minute_bar_open";

function isTrustworthyOneMinuteBar(bar: MinuteBar): boolean {
  return (
    bar.barIntervalMinutes === 1 &&
    (bar.quoteSource === "tencent" || bar.quoteSource === "sina" || bar.quoteSource === "eastmoney")
  );
}

/** Settled shares are all shares bought before the sell's Beijing trading day. */
function settledSharesFor(state: RunningState, code: string, tradeDate: string): number {
  let settled = 0;
  for (const entry of state.entries) {
    if (entry.code !== code) continue;
    if (entry.side === "buy") {
      if (beijingDateLabel(entry.at) < tradeDate) settled += entry.qty;
    } else {
      // Sells already applied earlier in this replay consumed settled shares.
      settled -= entry.qty;
    }
  }
  return Math.max(0, Math.floor(settled));
}

export function fullRebuildHasPriorFills(
  priorSignals: readonly { id: string }[],
  priorFills: number,
  currentFills: number,
  rejectedNoQuote = 0,
): boolean {
  // A replay that loses quote coverage turns previously filled orders into
  // rejected_no_quote rows. If the same replay also happens to fill a newer
  // order, the old "currentFills === 0" check alone is bypassed and the
  // full-rebuild delete wipes the channel's whole position/NAV history.
  // Treat any no-quote rejection over existing fills as an incomplete replay.
  return (
    priorSignals.length > 0 &&
    priorFills > 0 &&
    (currentFills === 0 || rejectedNoQuote > 0)
  );
}

function shiftDateLabel(label: string, days: number): string {
  const base = Date.parse(`${label}T00:00:00.000Z`);
  return new Date(base + days * 86_400_000).toISOString().slice(0, 10);
}

function beijingLabelToDate(label: string): Date {
  return new Date(`${label.replace(" ", "T")}:00+08:00`);
}

/** In-flight-deduplicating quote memo shared by every channel in one replay. */
export function createMarketMemo(provider: PaperMarketProvider) {
  const cache = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const existing = cache.get(key);
    if (existing) return existing as Promise<T>;
    const pending = load().catch((error) => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    return pending;
  };
  /**
   * One daily series per code and range. The per-day close refetched the
   * same 20 day window for every day of the same code, which is what made the
   * NAV the most expensive part of a replay.
   */
  const series = (code: string, startDate: string, endDate: string) =>
    once(`series|${code}|${startDate}|${endDate}`, () => {
      const loadSeries = provider.series;
      return loadSeries
        ? loadSeries(code, startDate, endDate)
        : provider.dailyClose(code, endDate).then((close) =>
            close == null ? [] : [{ time: endDate, close } as DailyBar],
          );
    });

  return {
    bars: (code: string, startDate: string, endDate: string) =>
      once(`bars|${code}|${startDate}|${endDate}`, () => provider.bars(code, startDate, endDate)),
    prevClose: (code: string, beforeDate: string) =>
      once(`prev|${code}|${beforeDate}`, () => provider.prevClose(code, beforeDate)),
    dailyClose: (code: string, date: string) =>
      once(`close|${code}|${date}`, () => provider.dailyClose(code, date)),
    latestPrice: (code: string) =>
      once(`last|${code}`, () => (provider.latestPrice ? provider.latestPrice(code) : Promise.resolve(null))),
    series,
    closeInSeries: (code: string, date: string, startDate: string, endDate: string) =>
      once(`close|${code}|${date}`, async () => {
        const rows = await series(code, startDate, endDate);
        return dailyCloseFromSeries(rows, date);
      }),
  };
}

/**
 * The close of one day, read from a daily series.
 *
 * The window matches the per-day close exactly: the last close of the twenty
 * days up to and including the requested day.
 */
export function dailyCloseFromSeries(
  rows: readonly { time: string; close: number }[],
  date: string,
): number | null {
  const earliest = shiftDateLabel(date, -20);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row || row.time > date) continue;
    if (row.time < earliest) break;
    if (row.close > 0) return row.close;
  }
  return null;
}

type MarketMemo = ReturnType<typeof createMarketMemo>;

/**
 * How many quote requests may leave the process at the same time.
 *
 * The quote sources are public endpoints: the point is to stop waiting for
 * them one after another, not to hammer them.
 */
export const PAPER_MARKET_PREFETCH_CONCURRENCY = 4;

/**
 * Run the given loads concurrently, in bounded batches.
 *
 * A failed load is swallowed on purpose: the memo drops failed keys so a
 * later attempt can retry them, and the simulation itself turns an unavailable
 * quote source into a rejected order. Warming must not change that.
 */
async function warmMarketLoads(
  loads: Map<string, () => Promise<unknown>>,
  concurrency: number,
): Promise<void> {
  const queue = [...loads.values()];
  const limit = Math.max(1, concurrency);
  for (let index = 0; index < queue.length; index += limit) {
    await Promise.all(
      queue.slice(index, index + limit).map((load) => load().catch(() => undefined)),
    );
  }
}

/**
 * Warm the market cache for every quote the replay of these legs will need.
 *
 * The account state makes the replay sequential: the first leg of a code used
 * to wait for its own fetch while every other fetch sat idle, which was the
 * dominant cost of a channel replay (about 16 of 17.8 seconds for one
 * channel). The warmed keys are exactly the ones the memo caches, so the
 * results are identical - only the timing of the requests changes.
 */
export async function prefetchMarketMemo(
  legs: readonly PaperTradeLeg[],
  memo: MarketMemo,
  options: { asOf?: Date; concurrency?: number } = {},
): Promise<void> {
  const asOf = options.asOf ?? new Date();
  const todayLabel = beijingDateLabel(asOf);
  const loads = new Map<string, () => Promise<unknown>>();

  for (const leg of legs) {
    if (leg.anchorMissing || !leg.signalAt) continue;
    const tradeDate = beijingDateLabel(leg.signalAt);
    const endDate = shiftDateLabel(tradeDate, 10);
    const barsKey = `bars|${leg.code}|${tradeDate}`;
    if (!loads.has(barsKey)) {
      loads.set(barsKey, () => memo.bars(leg.code, tradeDate, endDate));
    }
    const prevKey = `prev|${leg.code}|${tradeDate}`;
    if (!loads.has(prevKey)) {
      loads.set(prevKey, () => memo.prevClose(leg.code, tradeDate));
    }
    if (tradeDate === todayLabel) {
      const lastKey = `last|${leg.code}`;
      if (!loads.has(lastKey)) {
        loads.set(lastKey, () => memo.latestPrice(leg.code));
      }
    }
  }

  await warmMarketLoads(loads, options.concurrency ?? PAPER_MARKET_PREFETCH_CONCURRENCY);
}

/**
 * Warm the daily closes the NAV series will ask for.
 *
 * The NAV values every open position on every weekday of the window, and each
 * (code, day) pair is a separate request. Only the codes that were bought and
 * the days from the first entry onwards can ever be priced, so the warmed set
 * stays small.
 */
export async function prefetchNavCloses(
  entries: readonly { code: string; at: Date }[],
  memo: MarketMemo,
  window: { start: Date; asOf: Date },
  options: { concurrency?: number; seriesStart?: string; seriesEnd?: string } = {},
): Promise<void> {
  const days = beijingWeekdaysBetween(window.start, window.asOf);
  if (days.length === 0) return;
  const firstDayByCode = new Map<string, string>();
  for (const entry of entries) {
    const day = beijingDateLabel(entry.at);
    const known = firstDayByCode.get(entry.code);
    if (!known || day < known) firstDayByCode.set(entry.code, day);
  }
  const loads = new Map<string, () => Promise<unknown>>();
  for (const [code, firstDay] of firstDayByCode) {
    if (options.seriesStart && options.seriesEnd) {
      const seriesStart = options.seriesStart;
      const seriesEnd = options.seriesEnd;
      const key = `series|${code}|${seriesStart}|${seriesEnd}`;
      if (!loads.has(key)) {
        loads.set(key, () => memo.series(code, seriesStart, seriesEnd));
      }
      continue;
    }
    for (const day of days) {
      if (day < firstDay) continue;
      const key = `close|${code}|${day}`;
      if (loads.has(key)) continue;
      loads.set(key, () => memo.dailyClose(code, day));
    }
  }
  await warmMarketLoads(loads, options.concurrency ?? PAPER_MARKET_PREFETCH_CONCURRENCY);
}

async function quoteOrNull<T>(load: () => Promise<T | null>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (isQuoteSourceUnavailableError(error)) return null;
    throw error;
  }
}

/**
 * Value open positions at the prices visible at the decision instant. A code
 * without a quote keeps its average cost, matching the NAV fallback.
 */
export function valuesMarketValue(
  positions: ReadonlyMap<string, { qty: number; avgCost: number }>,
  prices: ReadonlyMap<string, number>,
): number {
  let total = 0;
  for (const [code, position] of positions) {
    total += position.qty * (prices.get(code) ?? position.avgCost);
  }
  return total;
}

/**
 * One stable identity per (source row, stock, side). Replaying the same rule
 * version must produce the exact same key so orders, lots and trades can be
 * reconciled without heuristics.
 */
export function orderKeyFor(leg: PaperTradeLeg, side: OrderSide): string {
  // The channel and its identity context are part of the key. Source ids and
  // parser versions are not globally unique across channels, and a rename can
  // legitimately produce a new decision for the same archived source row.
  return [
    leg.channelId,
    leg.signalContextVersion,
    leg.sourceTable,
    leg.sourceId,
    leg.code,
    side,
    leg.parserVersion,
  ].join("|");
}

export interface PlannedOrderRecord {
  leg: PaperTradeLeg;
  side: OrderSide;
  /** Stable identity of the intent: source row + stock + side. */
  orderKey: string;
  qty: number;
  fillPrice: number | null;
  fee: number;
  status: OrderStatus;
  rejectReason: string | null;
  anchorPrice: number | null;
  nextBarOpen: number | null;
  tradingDate: string;
  fillAt: Date | null;
  quoteSource?: QuoteSource | null;
  barIntervalMinutes?: number | null;
  fillBarAt?: Date | null;
  marketSemantics?: string | null;
}

export interface PaperNavPoint {
  tradingDate: string;
  cash: number;
  marketValue: number;
  totalValue: number;
  dayPnl: number;
  cumPnl: number;
  positionCount: number;
}

export interface PaperPositionState {
  code: string;
  name: string;
  qty: number;
  avgCost: number;
  lastPrice: number | null;
}

export interface ChannelScoreSnapshot {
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
}

export interface ChannelSimulation {
  channelId: string;
  orders: PlannedOrderRecord[];
  closed: ClosedTrade[];
  orphans: LedgerEntry[];
  /** Remaining FIFO buy lots, one row per unmatched purchase. */
  openLots: PaperOpenLotRecord[];
  nav: PaperNavPoint[];
  positions: PaperPositionState[];
  orphanSellCount: number;
  scores: ChannelScoreSnapshot[];
}

export interface PaperOpenLotRecord {
  code: string;
  name: string;
  qty: number;
  entryPrice: number;
  entryFeeRemaining: number;
  entryAt: Date;
  orderKey: string | null;
}

export interface SimulateOptions {
  /** Left edge of the NAV calendar; defaults to PAPER_BACKFILL_DAYS before asOf. */
  windowStart?: Date;
  asOf?: Date;
  memo?: MarketMemo;
  /**
   * The channel's rejected intents of the same window. A rejected_no_target
   * sell that carries a raw hint token is re-examined here against the
   * positions the account holds at that moment: when exactly one held stock
   * matches the token, the sell binds to it. This is a fact-based
   * disambiguation driven by the account's own state, never a price guess.
   */
  rejections?: readonly PaperRejectedIntent[];
}

interface RunningState {
  cash: number;
  positions: Map<string, { name: string; qty: number; avgCost: number }>;
  entries: LedgerEntry[];
  orphanSells: LedgerEntry[];
}

/**
 * Resolve the close of one trading day for a leg.
 *
 * Both the historical / empty-book close fallback and a conditional limit sell
 * whose day carries no 1-minute bar must read the same close, so the chain
 * (last trustworthy minute bar -> daily close -> direct Tencent daily kline)
 * lives in exactly one place and cannot drift apart.
 */
async function resolveDayClose(
  memo: MarketMemo,
  code: string,
  tradingDate: string,
  oneMinuteBars: readonly MinuteBar[],
): Promise<{ closePrice: number | null; closeBar: MinuteBar | null }> {
  const dayBars = oneMinuteBars.filter((bar) => bar.time.slice(0, 10) === tradingDate);
  const closeBar = dayBars[dayBars.length - 1] ?? null;
  let closePrice =
    closeBar?.close ?? (await quoteOrNull(() => memo.dailyClose(code, tradingDate))) ?? null;
  // Historical and flat-book closes must fill even when the shared quote
  // chain is circuit-broken: fall back to a direct Tencent daily close.
  if (closePrice == null || !Number.isFinite(closePrice) || closePrice <= 0) {
    try {
      const symbol = code.startsWith("6") ? "sh" + code : code.startsWith("0") || code.startsWith("3") ? "sz" + code : "bj" + code;
      const url = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=" + symbol + ",day," + tradingDate + "," + tradingDate + ",1,bfq";
      const response = await fetch(url, { headers: { Referer: "https://gu.qq.com/" }, signal: AbortSignal.timeout(10_000) });
      const payload = await response.json() as { data?: Record<string, { day?: unknown[][] }> };
      const dayRows = payload?.data?.[symbol]?.day;
      const close = Array.isArray(dayRows) && dayRows.length > 0 ? Number(dayRows[dayRows.length - 1]?.[2]) : null;
      if (close != null && Number.isFinite(close) && close > 0) closePrice = close;
    } catch {
      // keep closePrice null; the caller will reject as unverifiable
    }
  }
  return {
    closePrice:
      closePrice != null && Number.isFinite(closePrice) && closePrice > 0 ? closePrice : null,
    closeBar,
  };
}

/** A one-minute-shaped bar carrying the day's close, so planFill stays verifiable. */
function syntheticCloseBar(tradingDate: string, closePrice: number): MinuteBar {
  return {
    time: `${tradingDate} 15:00`,
    open: closePrice,
    high: closePrice,
    low: closePrice,
    close: closePrice,
    volume: 1,
    ohlcComplete: true,
    quoteSource: "eastmoney",
    barIntervalMinutes: 1,
  };
}

async function planLegOrder(
  leg: PaperTradeLeg,
  state: RunningState,
  memo: MarketMemo,
  asOf: Date,
): Promise<PlannedOrderRecord> {
  const side: OrderSide = leg.action === "sell" ? "sell" : "buy";
  const orderKey = orderKeyFor(leg, side);
  const todayLabel = beijingDateLabel(asOf);

  if (leg.anchorMissing || !leg.signalAt) {
    return {
      leg,
      side,
      orderKey,
      qty: 0,
      fillPrice: null,
      fee: 0,
      status: "rejected_no_anchor",
      rejectReason: "missing_anchor",
      anchorPrice: null,
      nextBarOpen: null,
      tradingDate: todayLabel,
      fillAt: null,
    };
  }

  const tradeDate = beijingDateLabel(leg.signalAt);
  const endDate = shiftDateLabel(tradeDate, 10);
  const isHistoricalSignal = tradeDate < todayLabel;
  const position = state.positions.get(leg.code);
  const existingPositionShares = position?.qty ?? 0;
  const availableShares =
    side === "sell" ? settledSharesFor(state, leg.code, tradeDate) : 0;
  const sameDay = tradeDate === todayLabel;
  // Size the order against the account as it was valued when the signal was
  // visible (the market value feeds totalValue, which callers still receive).
  const valuations = await Promise.all(
    [...state.positions.entries()].map(async ([code, held]) => {
      const live = sameDay ? await quoteOrNull(() => memo.latestPrice(code)) : null;
      const visibleClose = live ?? (await quoteOrNull(() => memo.prevClose(code, tradeDate)));
      return [code, visibleClose ?? held.avgCost] as const;
    }),
  );
  const valuationByCode = new Map(valuations);
  const marketValue = valuesMarketValue(state.positions, valuationByCode);
  const totalValue = state.cash + marketValue;

  const anchorPrice = sameDay ? await quoteOrNull(() => memo.latestPrice(leg.code)) : null;

  let bars: MinuteBar[];
  try {
    bars = await memo.bars(leg.code, tradeDate, endDate);
  } catch (error) {
    if (!isQuoteSourceUnavailableError(error)) throw error;
    // An empty-book liquidation (持仓都取关 / 持仓：空仓) must still fill when the
    // minute-bar source is unavailable: fall back to the day's close, an
    // observable price, rather than rejecting a flat-book directive. The same
    // fallback applies to historical signals whose bars have rolled out of the
    // provider retention window, so a full rebuild cannot erase prior fills.
    if (!(leg.closeFallback || isHistoricalSignal) || !leg.signalAt) {
      return {
        leg,
        side,
        orderKey,
        qty: 0,
        fillPrice: null,
        fee: 0,
        status: "rejected_no_quote",
        rejectReason: "quote_source_unavailable",
        anchorPrice,
        nextBarOpen: null,
        tradingDate: tradeDate,
        fillAt: null,
      };
    }
    bars = [];
  }
  const oneMinuteBars = bars.filter(isTrustworthyOneMinuteBar);
  const signalLabel = beijingMinuteLabel(leg.signalAt);
  const selectedBar = pickLatestBarAtOrBefore(oneMinuteBars, signalLabel);

  // Conditional limit sell (#79): "开盘五个点我就卖了" places a limit sell at
  // prevClose * (1 + p/100). The condition is about the whole trading day, not
  // the signal minute, so it must be evaluated even when the signal landed in
  // the pre-open gap (no 1-minute bar covers it). It fills at the limit price
  // when a bar of the day reaches it, and otherwise at the day's close (#80),
  // so a placed order never lapses silently.
  const limitPercent = side === "sell" ? leg.limitPercentAbovePrevClose ?? null : null;
  if (limitPercent != null) {
    const tradingDate = leg.signalAt ? beijingDateLabel(leg.signalAt) : null;
    if (tradingDate) {
      const prevClose = (await quoteOrNull(() => memo.prevClose(leg.code, tradingDate))) ?? 0;
      // Only a historical replay or an explicit close-fallback leg may read the
      // day's close. A same-day live signal keeps the strict minute-bar rule, so
      // a suspended stock without quotes is never filled silently.
      const closeFallbackAllowed = leg.closeFallback === true || isHistoricalSignal;
      if (!(prevClose > 0) && !closeFallbackAllowed) {
        // Without a previous close the limit cannot be evaluated, so the leg
        // must never degrade into an unconditional market sell.
        return {
          leg,
          side,
          orderKey,
          qty: 0,
          fillPrice: null,
          fee: 0,
          status: "rejected_unverifiable_market",
          rejectReason: "no_prev_close",
          anchorPrice,
          nextBarOpen: null,
          tradingDate,
          fillAt: null,
          quoteSource: null,
          barIntervalMinutes: null,
          fillBarAt: null,
          marketSemantics: PAPER_MARKET_SEMANTICS,
        };
      }
      if (!(prevClose > 0)) {
        console.log(
          "[PAPER][conditional] " + leg.code + " prevClose unavailable on " + tradingDate +
            "; filling at the day close",
        );
      }
      const limitPrice = prevClose > 0 ? prevClose * (1 + limitPercent / 100) : null;
      const dayBars = oneMinuteBars.filter((bar) => bar.time.slice(0, 10) === tradingDate);
      const touch = limitPrice == null ? undefined : dayBars.find((bar) => bar.high >= limitPrice);
      let fillBar: MinuteBar | null = touch ?? dayBars[dayBars.length - 1] ?? null;
      let fillPrice: number | null = touch ? limitPrice : fillBar?.close ?? null;
      // True when the order ends at the day's close instead of at a touched bar.
      let closedAtDayClose = !touch;
      if (!fillBar || fillPrice == null || !Number.isFinite(fillPrice) || fillPrice <= 0) {
        if (!closeFallbackAllowed) {
          return {
            leg,
            side,
            orderKey,
            qty: 0,
            fillPrice: null,
            fee: 0,
            status: "rejected_unverifiable_market",
            rejectReason: "no_close_bar",
            anchorPrice,
            nextBarOpen: null,
            tradingDate,
            fillAt: null,
            quoteSource: null,
            barIntervalMinutes: null,
            fillBarAt: null,
            marketSemantics: PAPER_MARKET_SEMANTICS,
          };
        }
        // The day carries no usable 1-minute bar (retention roll-out or a
        // circuit-broken quote chain). Reuse the shared close resolution so the
        // conditional order still ends at an observable price.
        const resolved = await resolveDayClose(memo, leg.code, tradingDate, oneMinuteBars);
        if (resolved.closePrice == null) {
          return {
            leg,
            side,
            orderKey,
            qty: 0,
            fillPrice: null,
            fee: 0,
            status: "rejected_unverifiable_market",
            rejectReason: "no_close_bar",
            anchorPrice,
            nextBarOpen: null,
            tradingDate,
            fillAt: null,
            quoteSource: null,
            barIntervalMinutes: null,
            fillBarAt: null,
            marketSemantics: PAPER_MARKET_SEMANTICS,
          };
        }
        fillBar = resolved.closeBar
          ? { ...resolved.closeBar, open: resolved.closePrice }
          : syntheticCloseBar(tradingDate, resolved.closePrice);
        fillPrice = resolved.closePrice;
        closedAtDayClose = true;
      }
      const plan = planFill({
        side,
        bar: fillBar,
        prevClose,
        code: leg.code,
        name: leg.name,
        availableShares,
        existingPositionShares,
        totalValue,
        availableCash: state.cash,
        executionPrice: fillPrice,
        quantityRatio: leg.quantityRatio ?? null,
        targetNotionalRatio: leg.targetNotionalRatio ?? null,
      });
      const fillBarAt = plan.status === "filled" ? beijingLabelToDate(fillBar.time) : null;
      return {
        leg,
        side,
        orderKey,
        qty: plan.qty,
        fillPrice: plan.status === "filled" ? plan.fillPrice : null,
        fee: plan.fee,
        status: plan.status,
        rejectReason: plan.status === "filled" ? null : plan.status,
        anchorPrice,
        nextBarOpen: fillBar.open,
        tradingDate,
        // A close fill stamps the signal instant, the same convention the
        // historical close fallback uses; a touched limit keeps its bar time.
        fillAt:
          plan.status === "filled"
            ? closedAtDayClose
              ? leg.signalAt
              : beijingLabelToDate(fillBar.time)
            : null,
        quoteSource: fillBar.quoteSource,
        barIntervalMinutes: fillBar.barIntervalMinutes,
        fillBarAt,
        marketSemantics: PAPER_MARKET_SEMANTICS,
      };
    }
  }

  // Open-market sell (#80): "开盘就卖了" fills at the day's open price (the
  // call-auction result), not at the signal-minute bar. The first bar of the
  // day carries that open.
  const atOpen = side === "sell" && leg.atOpen === true;
  if (atOpen) {
    // The open fill needs the day's first bar, not a bar at the signal minute;
    // a pre-open signal has no selectedBar, so key the day off the signal date.
    // The top guard already rejects a missing signalAt, so this is non-null here.
    const tradingDate = beijingDateLabel(leg.signalAt!);
    const prevClose = (await quoteOrNull(() => memo.prevClose(leg.code, tradingDate))) ?? 0;
    const dayBars = oneMinuteBars.filter((bar) => bar.time.slice(0, 10) === tradingDate);
    const openBar = dayBars[0];
    if (openBar) {
      console.log("[PAPER][atOpen] " + leg.code + " openBar.open=" + openBar.open + " time=" + openBar.time);
      const plan = planFill({
        side,
        bar: openBar,
        prevClose,
        code: leg.code,
        name: leg.name,
        availableShares,
        existingPositionShares,
        totalValue,
        availableCash: state.cash,
        executionPrice: openBar.open,
        quantityRatio: leg.quantityRatio ?? null,
        targetNotionalRatio: leg.targetNotionalRatio ?? null,
      });
      return {
        leg,
        side,
        orderKey,
        qty: plan.qty,
        fillPrice: plan.status === "filled" ? plan.fillPrice : null,
        fee: plan.fee,
        status: plan.status,
        rejectReason: plan.status === "filled" ? null : plan.status,
        anchorPrice,
        nextBarOpen: openBar.open,
        tradingDate,
        fillAt: plan.status === "filled" ? beijingLabelToDate(openBar.time) : null,
        quoteSource: openBar.quoteSource,
        barIntervalMinutes: openBar.barIntervalMinutes,
        fillBarAt: plan.status === "filled" ? beijingLabelToDate(openBar.time) : null,
        marketSemantics: PAPER_MARKET_SEMANTICS,
      };
    }
  }

  // A historical replay must survive rolling minute-bar retention. Once the
  // quote sources no longer carry that day's bars, a whole-channel rebuild
  // would otherwise turn past fills into rejections and delete real history.
  // The user-approved fallback is that day's close, an observable price.
  // Same-day live signals keep the strict minute-bar semantics.
  const closeFallbackEligible =
    Boolean(leg.signalAt) &&
    !selectedBar &&
    (leg.closeFallback || isHistoricalSignal);
  if (closeFallbackEligible && leg.signalAt) {
    const tradingDate = beijingDateLabel(leg.signalAt);
    const { closePrice, closeBar } = await resolveDayClose(
      memo,
      leg.code,
      tradingDate,
      oneMinuteBars,
    );
    if (closePrice != null) {
      const prevClose = (await quoteOrNull(() => memo.prevClose(leg.code, tradingDate))) ?? 0;
      // A synthetic bar at the close price: planFill only reads open/volume,
      // so a one-minute-shaped bar carrying the close keeps it verifiable.
      const syntheticBar: MinuteBar = closeBar
        ? { ...closeBar, open: closePrice }
        : syntheticCloseBar(tradingDate, closePrice);
      const plan = planFill({
        side,
        bar: syntheticBar,
        prevClose,
        code: leg.code,
        name: leg.name,
        availableShares,
        existingPositionShares,
        totalValue,
        availableCash: state.cash,
        executionPrice: closePrice,
        quantityRatio: leg.quantityRatio ?? null,
        targetNotionalRatio: leg.targetNotionalRatio ?? null,
      });
      const fillBarAt = plan.status === "filled" ? beijingLabelToDate(syntheticBar.time) : null;
      return {
        leg,
        side,
        orderKey,
        qty: plan.qty,
        fillPrice: plan.status === "filled" ? plan.fillPrice : null,
        fee: plan.fee,
        status: plan.status,
        rejectReason: plan.status === "filled" ? null : plan.status,
        anchorPrice,
        nextBarOpen: closePrice,
        tradingDate,
        fillAt: plan.status === "filled" ? leg.signalAt : null,
        quoteSource: syntheticBar.quoteSource,
        barIntervalMinutes: syntheticBar.barIntervalMinutes,
        fillBarAt,
        marketSemantics: PAPER_MARKET_SEMANTICS,
      };
    }
  }

  if (selectedBar) {
    const tradingDate = selectedBar.time.slice(0, 10);
    const prevClose = (await quoteOrNull(() => memo.prevClose(leg.code, tradingDate))) ?? 0;

    const plan = planFill({
      side,
      bar: selectedBar,
      prevClose,
      code: leg.code,
      name: leg.name,
      availableShares,
      existingPositionShares,
      totalValue,
      availableCash: state.cash,
      executionPrice: selectedBar.open,
      quantityRatio: leg.quantityRatio ?? null,
      targetNotionalRatio: leg.targetNotionalRatio ?? null,
    });

    const fillBarAt =
      plan.status === "filled" ? beijingLabelToDate(selectedBar.time) : null;
    return {
      leg,
      side,
      orderKey,
      qty: plan.qty,
      fillPrice: plan.status === "filled" ? plan.fillPrice : null,
      fee: plan.fee,
      status: plan.status,
      rejectReason: plan.status === "filled" ? null : plan.status,
      anchorPrice,
      nextBarOpen: selectedBar.open,
      tradingDate,
      fillAt: plan.status === "filled" ? leg.signalAt : null,
      quoteSource: selectedBar.quoteSource,
      barIntervalMinutes: selectedBar.barIntervalMinutes,
      fillBarAt,
      marketSemantics: PAPER_MARKET_SEMANTICS,
    };
  }

  return {
    leg,
    side,
    orderKey,
    qty: 0,
    fillPrice: null,
    fee: 0,
    status: "rejected_unverifiable_market",
    rejectReason:
      bars.length === 0
        ? "empty_one_minute_bars"
        : oneMinuteBars.length === 0
          ? "no_strict_one_minute_bar"
          : "no_bar_at_signal",
    anchorPrice,
    nextBarOpen: null,
    tradingDate: tradeDate,
    fillAt: null,
    quoteSource: null,
    barIntervalMinutes: null,
    fillBarAt: null,
    marketSemantics: null,
  };
}

function applyFill(state: RunningState, order: PlannedOrderRecord): void {
  const { leg, side, qty, fillPrice, fee } = order;
  if (order.status !== "filled" || qty <= 0 || fillPrice == null || !leg.signalAt) {
    if (side === "sell" && order.status === "rejected_no_position") {
      state.orphanSells.push({
        channelId: leg.channelId,
        code: leg.code,
        name: leg.name,
        side,
        qty: 0,
        price: 0,
        fee: 0,
        at: order.fillAt ?? leg.signalAt ?? new Date(0),
        orderKey: order.orderKey,
        orphan: true,
      });
    }
    return;
  }
  const notional = qty * fillPrice;
  if (side === "buy") {
    state.cash -= notional + fee;
    const previous = state.positions.get(leg.code);
    const newQty = (previous?.qty ?? 0) + qty;
    const newCost =
      ((previous?.qty ?? 0) * (previous?.avgCost ?? 0) + notional + fee) / newQty;
    state.positions.set(leg.code, { name: leg.name || previous?.name || "", qty: newQty, avgCost: newCost });
  } else {
    state.cash += notional - fee;
    const previous = state.positions.get(leg.code);
    if (previous) {
      previous.qty -= qty;
      if (previous.qty <= 0) state.positions.delete(leg.code);
    }
  }
  state.entries.push({
    channelId: leg.channelId,
    code: leg.code,
    name: leg.name,
    side,
    qty,
    price: fillPrice,
    fee,
    // Priced at the first bar after the signal, so the ledger must also be
    // stamped at that execution instant, never at arrival time.
    at: order.fillAt ?? leg.signalAt,
    orderKey: order.orderKey,
  });
}

/**
 * Beijing trading-day calendar helpers. `weekday` is only the first filter:
 * holidays are excluded lazily, because a day with no bar for any held symbol
 * is not evidence of a holiday when the account holds nothing.
 */
function beijingWeekdaysBetween(start: Date, end: Date): string[] {
  const days: string[] = [];
  const startLabel = beijingDateLabel(start);
  const endLabel = beijingDateLabel(end);
  // Anchor on UTC noon so date arithmetic cannot slip a day at +08:00.
  let cursor = new Date(`${startLabel}T00:00:00.000+08:00`);
  const limit = new Date(`${endLabel}T00:00:00.000+08:00`).getTime();
  while (cursor.getTime() <= limit) {
    // 00:00+08:00 is 16:00Z the previous day; read the Beijing weekday off +8h.
    const beijingWeekday = new Date(cursor.getTime() + 8 * 3_600_000).getUTCDay();
    if (beijingWeekday >= 1 && beijingWeekday <= 5) {
      days.push(beijingDateLabel(cursor));
    }
    cursor = new Date(cursor.getTime() + 86_400_000);
  }
  return days;
}

/**
 * Replay the account into a daily NAV series.
 *
 * Every weekday between `start` and `asOf` gets a point, even when nothing
 * traded and no position is open, so a flat account still shows a flat line
 * instead of a chart with holes. A day is dropped only when it is a known
 * non-trading day, detected by asking the provider for the close of an open
 * position and getting nothing back.
 */
async function computeNav(
  entries: LedgerEntry[],
  memo: MarketMemo,
  window: { start: Date; asOf: Date },
): Promise<PaperNavPoint[]> {
  const sorted = entries.slice().sort((a, b) => a.at.getTime() - b.at.getTime());
  const days = beijingWeekdaysBetween(window.start, window.asOf);
  if (days.length === 0) return [];

  // Every open position is priced on every weekday. The series of a code is
  // fetched once and then answers every close of that code.
  const seriesStart = beijingDateLabel(window.start);
  const seriesEnd = beijingDateLabel(window.asOf);
  await prefetchNavCloses(sorted, memo, window, { seriesStart, seriesEnd });

  const nav: PaperNavPoint[] = [];
  let cursor = 0;
  let cash = INITIAL_CAPITAL;
  let previousTotal = INITIAL_CAPITAL;
  const positions = new Map<string, { qty: number; avgCost: number }>();

  // The corporate actions of the codes that are held: on the ex day the
  // holder gets the dividend and the bonus shares, so the raw price drop is
  // not a loss of the account. The events of a code do not change, and the
  // answer is cached for a day.
  const eventsByCode = new Map<string, AdjustmentEvent[]>();
  const eventsFor = async (code: string): Promise<AdjustmentEvent[]> => {
    let events = eventsByCode.get(code);
    if (!events) {
      events = await fetchAdjustmentEvents(code, seriesStart, seriesEnd).catch(() => []);
      eventsByCode.set(code, events);
    }
    return events;
  };

  for (const day of days) {
    // Apply every entry that happened on or before this day before valuing it.
    while (cursor < sorted.length && beijingDateLabel(sorted[cursor]!.at) <= day) {
      const entry = sorted[cursor]!;
      if (entry.side === "buy") {
        cash -= entry.qty * entry.price + entry.fee;
        const previous = positions.get(entry.code);
        const newQty = (previous?.qty ?? 0) + entry.qty;
        const newCost =
          ((previous?.qty ?? 0) * (previous?.avgCost ?? 0) + entry.qty * entry.price) / newQty;
        positions.set(entry.code, { qty: newQty, avgCost: newCost });
      } else {
        cash += entry.qty * entry.price - entry.fee;
        const previous = positions.get(entry.code);
        if (previous) {
          previous.qty -= entry.qty;
          if (previous.qty <= 0) positions.delete(entry.code);
        }
      }
      cursor += 1;
    }

    // 除权除息：先让持仓拿到分红和送股，再按当天的收盘价估值。
    for (const [code, position] of [...positions]) {
      const events = await eventsFor(code);
      for (const event of events) {
        if (event.exDate !== day) continue;
        const { dividendCash } = applyCorporateAction(position, event);
        cash += dividendCash;
      }
    }

    let marketValue = 0;
    let pricedAny = false;
    for (const [code, position] of positions) {
      try {
        const close = await memo.closeInSeries(code, day, seriesStart, seriesEnd);
        if (close != null) pricedAny = true;
        marketValue += position.qty * (close ?? position.avgCost);
      } catch (error) {
        if (!isQuoteSourceUnavailableError(error)) throw error;
        // A source outage must not be mistaken for a market holiday. Keep the
        // account visible at cost until another day/source supplies a close.
        pricedAny = true;
        marketValue += position.qty * position.avgCost;
      }
    }

    // A weekday with no position is still a trading day for the account, but a
    // weekday where a held stock has no close at all is a holiday. Skip only
    // in the latter case.
    if (positions.size > 0 && !pricedAny) continue;

    const totalValue = cash + marketValue;
    nav.push({
      tradingDate: day,
      cash,
      marketValue,
      totalValue,
      dayPnl: totalValue - previousTotal,
      cumPnl: totalValue - INITIAL_CAPITAL,
      positionCount: positions.size,
    });
    previousTotal = totalValue;
  }
  return nav;
}

export function maxDrawdownOf(nav: readonly PaperNavPoint[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const point of nav) {
    if (point.totalValue > peak) peak = point.totalValue;
    if (peak > 0) {
      const drawdown = (peak - point.totalValue) / peak;
      if (drawdown > worst) worst = drawdown;
    }
  }
  return worst;
}

function cutoffMs(asOf: Date, windowDays: number): number {
  return asOf.getTime() - windowDays * 86_400_000;
}

/**
 * Both drawdown and orphan count are window-scoped: a 30-day score must never
 * inherit a 90-day drawdown or a 90-day orphan total.
 */
export function scoreChannelWindows(
  simulation: Pick<ChannelSimulation, "closed" | "nav" | "orphans">,
  asOf: Date,
): ChannelScoreSnapshot[] {
  return PAPER_SCORE_WINDOWS.map((windowDays) => {
    const cutoff = cutoffMs(asOf, windowDays);
    const closed = simulation.closed.filter((trade) => trade.exitAt.getTime() >= cutoff);
    const nav = simulation.nav.filter(
      (point) => beijingLabelToDate(`${point.tradingDate} 15:00`).getTime() >= cutoff,
    );
    const summary = scoreClosedTrades(closed);
    const orphanSells = simulation.orphans.filter((entry) => entry.at.getTime() >= cutoff).length;
    return {
      windowDays,
      trades: summary.trades,
      wins: summary.wins,
      winRate: summary.winRate,
      profitFactor: summary.profitFactor,
      expectancy: summary.expectancy,
      maxDrawdown: nav.length > 0 ? maxDrawdownOf(nav) : null,
      totalPnl: summary.totalPnl,
      orphanSells,
      rankable: summary.rankable,
    };
  });
}

export async function simulateChannelLegs(
  channelId: string,
  legs: readonly PaperTradeLeg[],
  provider: PaperMarketProvider = defaultMarketProvider,
  options: SimulateOptions = {},
): Promise<ChannelSimulation> {
  const asOf = options.asOf ?? new Date();
  const memo = options.memo ?? createMarketMemo(provider);
  const ordered = legs
    .filter((leg) => leg.channelId === channelId)
    .slice()
    .sort((a, b) => {
      const at = (a.signalAt?.getTime() ?? 0) - (b.signalAt?.getTime() ?? 0);
      if (at !== 0) return at;
      if (a.sourceTable !== b.sourceTable) return a.sourceTable === "Message" ? -1 : 1;
      return a.sourceId.localeCompare(b.sourceId);
    });

  // The account state makes the replay sequential, so every quote would
  // otherwise be fetched one after another. Warm the same memo keys first.
  await prefetchMarketMemo(ordered, memo, { asOf });

  const state: RunningState = {
    cash: INITIAL_CAPITAL,
    positions: new Map(),
    entries: [],
    orphanSells: [],
  };
  // Fold the channel's rejected_no_target sells into the same time-ordered
  // stream: a sell like 神州卖出 binds to a uniquely-held position at that
  // moment. The disambiguation uses the account state as it exists when the
  // sell happens, so a stock bought later cannot retroactively justify it.
  // Fold the channel's rejected_no_target sells into the same time-ordered
  // stream: a sell like 神州卖出 binds to a uniquely-held position at that
  // moment. The disambiguation uses the account state as it exists when the
  // sell happens, so a stock bought later cannot retroactively justify it.
  // A rejection has no trusted signalAt, so it is examined in sourceId order
  // (cuid is time-ordered) interleaved with the legs.
  const hintedQueue = (options.rejections ?? [])
    .filter(
      (rejection) =>
        rejection.channelId === channelId &&
        rejection.reason === "rejected_no_target" &&
        rejection.action === "sell" &&
        typeof rejection.hintText === "string" &&
        rejection.hintText.length >= 2 &&
        rejection.createdAt != null,
    )
    .slice()
    .sort(
      (a, b) =>
        (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0),
    );

  const tryHintedSell = async (reject: PaperRejectedIntent): Promise<void> => {
    const token = reject.hintText ?? "";
    // The abbreviation must resolve to exactly one stock the account holds now.
    const heldCandidates = stockCandidatesByPrefix(token).filter((c) => {
      const pos = state.positions.get(c.code);
      return pos !== undefined && pos.qty > 0;
    });
    if (heldCandidates.length !== 1) return;
    const target = heldCandidates[0]!;
    // The sell targets a position the account verifiably holds, and it fills
    // at the signal-minute bar open of that held stock - the observable price
    // at the moment the KOL said to sell, not the day's open and not a guess.
    // The rejection's creation instant supplies the signal time.
    const leg: PaperTradeLeg = {
      sourceTable: reject.sourceTable,
      sourceId: reject.sourceId,
      messageId: reject.messageId,
      originalMessageId: reject.originalMessageId,
      channelId: reject.channelId,
      signalContextVersion: reject.signalContextVersion,
      signalAt: reject.createdAt ?? null,
      anchorSource: "ingested_at",
      action: "sell",
      code: target.code,
      name: target.name,
      parserVersion: reject.parserVersion,
      anchorMissing: false,
      ...(reject.quantityRatio != null ? { quantityRatio: reject.quantityRatio } : {}),
      eligibilitySource: "position_alias",
      eligibilityReason: `hint:${token}`,
    };
    const order = await planLegOrder(leg, state, memo, asOf);
    orders.push(order);
    applyFill(state, order);
  };

  const orders: PlannedOrderRecord[] = [];
  for (const leg of ordered) {
    // Process hinted sells whose instant is at or before this leg, so the
    // position the sell binds to already exists when it is examined.
    while (
      hintedQueue.length > 0 &&
      (hintedQueue[0]!.createdAt?.getTime() ?? 0) <= (leg.signalAt?.getTime() ?? 0)
    ) {
      await tryHintedSell(hintedQueue.shift()!);
    }
    // An empty-book close (持仓都取关 / 持仓：空仓) liquidates every position the
    // account holds at this instant. Expand the marker leg into one sell leg
    // per held code, priced at that code's signal-minute bar open by
    // planLegOrder. Closing through applyFill/buildLedger keeps PaperPosition,
    // PaperLot, PaperTrade and PaperNav consistent and time-ordered - unlike
    // the old snapshot delete, which diverged the three tables.
    if (leg.emptyBook) {
      const heldCodes = [...state.positions.entries()]
        .filter(([, held]) => held.qty > 0)
        .map(([code]) => code);
      for (const code of heldCodes) {
        const held = state.positions.get(code)!;
        const sellLeg: PaperTradeLeg = {
          ...leg,
          action: "sell",
          code,
          name: held.name,
          emptyBook: false,
          // The flat-book directive must fill: take the signal-minute price
          // when a bar covers it, otherwise the day's close.
          closeFallback: true,
          eligibilitySource: leg.eligibilitySource ?? "empty_book",
          eligibilityReason: leg.eligibilityReason ?? "empty_book_close",
        };
        const order = await planLegOrder(sellLeg, state, memo, asOf);
        orders.push(order);
        applyFill(state, order);
      }
      continue;
    }
    const order = await planLegOrder(leg, state, memo, asOf);
    orders.push(order);
    applyFill(state, order);
  }
  while (hintedQueue.length > 0) await tryHintedSell(hintedQueue.shift()!);

  const ledger = buildLedger(state.entries);
  const openLots: PaperOpenLotRecord[] = [];
  for (const [key, lots] of ledger.openLots) {
    const code = key.slice(key.lastIndexOf("|") + 1);
    for (const lot of lots) {
      if (lot.qty <= 0) continue;
      openLots.push({
        code,
        name: lot.name,
        qty: lot.qty,
        entryPrice: lot.avgCost,
        entryFeeRemaining: lot.entryFeeRemaining,
        entryAt: lot.entryAt,
        orderKey: lot.entryOrderKey ?? null,
      });
    }
  }
  const nav = await computeNav(state.entries, memo, {
    start: options.windowStart ?? new Date(asOf.getTime() - PAPER_BACKFILL_DAYS * 86_400_000),
    asOf,
  });
  const positions: PaperPositionState[] = [];
  for (const [code, position] of state.positions) {
    const lastLabel = nav.length > 0 ? nav[nav.length - 1]!.tradingDate : beijingDateLabel(asOf);
    let lastPrice: number | null;
    try {
      lastPrice = await memo.dailyClose(code, lastLabel);
    } catch (error) {
      if (!isQuoteSourceUnavailableError(error)) throw error;
      lastPrice = position.avgCost;
    }
    if (position.qty > 0) {
      positions.push({ code, name: position.name, qty: position.qty, avgCost: position.avgCost, lastPrice });
    }
  }

  const base = {
    channelId,
    orders,
    closed: ledger.closed,
    orphans: [...ledger.orphans, ...state.orphanSells],
    openLots,
    nav,
    positions,
    orphanSellCount: ledger.orphans.length + state.orphanSells.length,
  };
  return { ...base, scores: scoreChannelWindows(base, asOf) };
}

export interface RunPaperDeskOptions {
  asOf?: Date;
  paperStart?: Date;
  channelIds?: readonly string[];
  provider?: PaperMarketProvider;
  deps?: PaperTradeLegDependencies;
  /** false: calculate only, do not write. */
  write?: boolean;
  /** Bounded channel concurrency; quote access is memoized across channels. */
  concurrency?: number;
  /**
   * Rebuild the selected channels from the current classification context.
   * Incremental runs reconcile only their replay window; a full rebuild is the
   * explicit operation used after a channel rename or manual override.
   */
  fullRebuild?: boolean;
  /**
   * Optional transactional guard for durable, channel-scoped rebuild jobs.
   * It runs before the first derived-state mutation so an expired or superseded
   * worker cannot partially overwrite a newer rebuild.
   */
  assertPersistAllowed?: (
    channelId: string,
    tx: Prisma.TransactionClient,
  ) => Promise<void>;
}

export interface PaperDeskResult {
  channels: number;
  legs: number;
  signalsWritten: number;
  /** Ledger-approved source messages that could not become executable legs. */
  rejectedSignals: number;
  /** Rejection audit rows upserted (zero when write=false). */
  rejectedSignalsWritten: number;
  ordersWritten: number;
  filled: number;
  rejected: number;
  orphanSells: number;
  closedTrades: number;
  openLots: number;
  skippedNoAnchor: number;
  /** Ledger rows scanned while looking for anchorless sources (lower bound if saturated). */
  anchorlessCandidates: number;
  /** Anchorless rows actually replayed in this run, after the sample cap. */
  anchorlessLoaded: number;
  /** Anchorless rows the cap dropped; non-zero means coverage is a sample. */
  anchorlessTruncated: number;
  /** True when the ledger scan itself hit its limit, so candidates is a floor. */
  anchorlessPoolSaturated: boolean;
  rejectedNoQuote: number;
  /** Wall-clock timings for the replay stages, in milliseconds. */
  timings: {
    load: number;
    simulate: number;
    persist: number;
    total: number;
  };
  startedAt: string;
  finishedAt: string;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export type PaperSignalAction = OrderSide | "mixed";

/** A source message with both directions is one signal, not two. */
export function summarizePaperSignalAction(
  actions: readonly OrderSide[],
): PaperSignalAction {
  let hasBuy = false;
  let hasSell = false;
  for (const action of actions) {
    if (action === "buy") hasBuy = true;
    if (action === "sell") hasSell = true;
  }
  if (hasBuy && hasSell) return "mixed";
  return hasSell ? "sell" : "buy";
}

function paperSignalIdentity(leg: PaperTradeLeg): string {
  return [
    leg.channelId,
    leg.signalContextVersion,
    leg.sourceTable,
    leg.sourceId,
    leg.parserVersion,
  ].join("|");
}

export async function persistChannel(
  simulation: ChannelSimulation,
  asOf: Date,
  windowStart: Date,
  rejections: readonly PaperRejectedIntent[],
  fullRebuild = false,
  assertPersistAllowed?: RunPaperDeskOptions["assertPersistAllowed"],
  db: typeof prisma = prisma,
): Promise<{
  signals: number;
  orders: number;
  rejections: number;
  lots: number;
  trades: number;
}> {
  const channelId = simulation.channelId;
  let signals = 0;
  let orders = 0;
  let rejectedSignals = 0;
  const uniqueRejections = new Map(
    rejections.map((rejection) => [paperRejectionKey(rejection), rejection]),
  );

  await db.$transaction(async (tx) => {
    if (assertPersistAllowed) {
      await assertPersistAllowed(channelId, tx);
    }
    if (fullRebuild) {
      // Safety net: a replay that derives zero executable legs must not wipe a
      // channel that already has fills in this window. This check MUST run
      // before the full-rebuild deletes below; checking afterwards sees zero
      // fills because the channel's signal/order rows have already been
      // removed, making the guard a no-op. The transaction rolls back on throw.
      const priorWindowSignals = await tx.paperSignal.findMany({
        where: {
          channelId,
          signalAt: { gte: windowStart, lte: asOf },
        },
        select: { id: true },
      });
      const priorFillsInWindow = priorWindowSignals.length > 0
        ? await tx.paperOrder.count({
            where: {
              channelId,
              status: "filled",
              signalId: { in: priorWindowSignals.map((row) => row.id) },
            },
          })
        : 0;
      const currentFills = simulation.orders.filter(
        (order) => order.status === "filled",
      ).length;
      const rejectedNoQuote = simulation.orders.filter(
        (order) => order.status === "rejected_no_quote",
      ).length;
      if (
        fullRebuildHasPriorFills(
          priorWindowSignals,
          priorFillsInWindow,
          currentFills,
          rejectedNoQuote,
        )
      ) {
        throw new Error(
          `paper full rebuild has incomplete quote coverage (${rejectedNoQuote} rejected_no_quote) over ${priorFillsInWindow} existing fills; refusing to overwrite paper history`,
        );
      }

      // All deletion predicates are channel-scoped. The order is the inverse
      // dependency order: derived trades/lots first, orders and signal audit
      // rows last, so a failed rebuild is retried from a coherent boundary.
      await tx.paperOrder.deleteMany({ where: { channelId } });
      await tx.paperSignal.deleteMany({ where: { channelId } });
      await tx.paperRejectedSignal.deleteMany({ where: { channelId } });
      await tx.paperLot.deleteMany({ where: { channelId } });
      await tx.paperTrade.deleteMany({ where: { channelId } });
      await tx.paperPosition.deleteMany({ where: { channelId } });
      await tx.paperNav.deleteMany({ where: { channelId } });
      await tx.paperScore.deleteMany({ where: { channelId } });
    }

    let rejectionInsertCount = 0;
    if (fullRebuild) {
      const rejectionRows = [...uniqueRejections].map(([rejectionKey, rejection]) => ({
        rejectionKey,
        sourceTable: rejection.sourceTable,
        sourceId: rejection.sourceId,
        messageId: rejection.messageId,
        originalMessageId: rejection.originalMessageId,
        channelId: rejection.channelId,
        signalContextVersion: rejection.signalContextVersion,
        action: rejection.action,
        code: rejection.code,
        name: rejection.name,
        parserVersion: rejection.parserVersion,
        reason: rejection.reason,
        ...(rejection.hintText ? { hintText: rejection.hintText } : {}),
      }));
      for (const batch of chunked(rejectionRows, PAPER_REBUILD_INSERT_BATCH_SIZE)) {
        const inserted = await tx.paperRejectedSignal.createMany({ data: batch });
        rejectionInsertCount += inserted.count;
      }
      rejectedSignals = rejectionInsertCount;
    } else {
      for (const [rejectionKey, rejection] of uniqueRejections) {
        await tx.paperRejectedSignal.upsert({
          where: { rejectionKey },
          update: {
            sourceTable: rejection.sourceTable,
            sourceId: rejection.sourceId,
            messageId: rejection.messageId,
            originalMessageId: rejection.originalMessageId,
            channelId: rejection.channelId,
            signalContextVersion: rejection.signalContextVersion,
            action: rejection.action,
            code: rejection.code,
            name: rejection.name,
            parserVersion: rejection.parserVersion,
            reason: rejection.reason,
            hintText: rejection.hintText ?? null,
          },
          create: {
            rejectionKey,
            sourceTable: rejection.sourceTable,
            sourceId: rejection.sourceId,
            messageId: rejection.messageId,
            originalMessageId: rejection.originalMessageId,
            channelId: rejection.channelId,
            signalContextVersion: rejection.signalContextVersion,
            action: rejection.action,
            code: rejection.code,
            name: rejection.name,
            parserVersion: rejection.parserVersion,
            reason: rejection.reason,
            hintText: rejection.hintText ?? null,
          },
        });
        rejectedSignals += 1;
      }
    }

    const signalGroups = new Map<string, {
      leg: PaperTradeLeg;
      actions: OrderSide[];
    }>();
    for (const order of simulation.orders) {
      // An anchorless row is an audit-only signal: it has no trustworthy
      // execution instant, so it must never be stamped into the timeline and
      // never counted as a written order. Its rejection is already reported by
      // `rejected_no_anchor` in the run summary.
      if (order.leg.signalAt == null) continue;
      const identity = paperSignalIdentity(order.leg);
      const group = signalGroups.get(identity);
      if (group) group.actions.push(order.side);
      else signalGroups.set(identity, { leg: order.leg, actions: [order.side] });
    }

    const signalIds = new Map<string, string>();
    const signalRows = [...signalGroups.values()].map((group) => {
      const leg = group.leg;
      const signalAt = leg.signalAt;
      if (signalAt == null) throw new Error("signalGroups contains an anchorless leg");
      return {
        sourceTable: leg.sourceTable,
        sourceId: leg.sourceId,
        messageId: leg.messageId,
        originalMessageId: leg.originalMessageId,
        channelId: leg.channelId,
        signalContextVersion: leg.signalContextVersion,
        action: summarizePaperSignalAction(group.actions),
        parserVersion: leg.parserVersion,
        signalAt,
        anchorSource: leg.anchorSource,
        anchorAt: signalAt,
        eligibilitySource: leg.eligibilitySource ?? null,
        eligibilityReason: leg.eligibilityReason ?? null,
      };
    });
    const signalData = signalRows;
    if (fullRebuild) {
      for (const batch of chunked(signalData, PAPER_REBUILD_INSERT_BATCH_SIZE)) {
        await tx.paperSignal.createMany({ data: batch, skipDuplicates: true });
      }
      // Resolve ids in bounded batches. A single OR with every signal in a
      // channel-sized replay can exceed PostgreSQL's bind-parameter limit.
      for (const batch of chunked(signalData, PAPER_REBUILD_INSERT_BATCH_SIZE)) {
        const persistedSignals = await tx.paperSignal.findMany({
          where: {
            channelId,
            OR: batch.map((row) => ({
              sourceTable: row.sourceTable,
              sourceId: row.sourceId,
              parserVersion: row.parserVersion,
              signalContextVersion: row.signalContextVersion,
            })),
          },
          select: {
            id: true,
            sourceTable: true,
            sourceId: true,
            parserVersion: true,
            signalContextVersion: true,
          },
        });
        for (const row of persistedSignals) {
          signalIds.set(
            [channelId, row.signalContextVersion, row.sourceTable, row.sourceId, row.parserVersion].join("|"),
            row.id,
          );
        }
      }
      signals = signalIds.size;
    } else {
      // Incremental replays may revisit existing rows. Keep the original
      // upsert semantics there so metadata and eligibility stay current.
      for (const [identity, group] of signalGroups) {
        const leg = group.leg;
        const signalAt = leg.signalAt;
        if (signalAt == null) continue;
        const action = summarizePaperSignalAction(group.actions);
        const signal = await tx.paperSignal.upsert({
          where: {
            channelId_sourceTable_sourceId_parserVersion_signalContextVersion: {
              channelId: leg.channelId,
              sourceTable: leg.sourceTable,
              sourceId: leg.sourceId,
              parserVersion: leg.parserVersion,
              signalContextVersion: leg.signalContextVersion,
            },
          },
          update: {
            messageId: leg.messageId,
            originalMessageId: leg.originalMessageId,
            action,
            matched: null,
            signalAt,
            anchorSource: leg.anchorSource,
            anchorAt: signalAt,
            eligibilitySource: leg.eligibilitySource ?? null,
            eligibilityReason: leg.eligibilityReason ?? null,
          },
          create: {
            sourceTable: leg.sourceTable,
            sourceId: leg.sourceId,
            messageId: leg.messageId,
            originalMessageId: leg.originalMessageId,
            channelId: leg.channelId,
            signalContextVersion: leg.signalContextVersion,
            action,
            parserVersion: leg.parserVersion,
            signalAt,
            anchorSource: leg.anchorSource,
            anchorAt: signalAt,
            eligibilitySource: leg.eligibilitySource ?? null,
            eligibilityReason: leg.eligibilityReason ?? null,
          },
          select: { id: true },
        });
        signalIds.set(identity, signal.id);
        signals += 1;
      }
    }

    const orderRows = simulation.orders
      .map((order) => {
        const leg = order.leg;
        const signalAt = leg.signalAt;
        if (signalAt == null) return null;
        const signalId = signalIds.get(paperSignalIdentity(leg));
        if (!signalId) return null;
        return {
          signalId,
          orderKey: order.orderKey,
          channelId,
          code: leg.code,
          name: leg.name,
          side: order.side,
          qty: order.qty,
          anchorPrice: order.anchorPrice,
          fetchPrice: order.fillPrice,
          nextBarOpen: order.nextBarOpen,
          fillPrice: order.fillPrice,
          fee: order.fee,
          status: order.status,
          rejectReason: order.rejectReason,
          fillAt: order.fillAt,
          tradingDate: order.tradingDate,
          anchorSource: leg.anchorSource,
          anchorAt: signalAt,
          quoteSource: order.quoteSource ?? null,
          barIntervalMinutes: order.barIntervalMinutes ?? null,
          fillBarAt: order.fillBarAt ?? null,
          marketSemantics: order.marketSemantics ?? null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
    if (fullRebuild) {
      for (const batch of chunked(orderRows, PAPER_REBUILD_INSERT_BATCH_SIZE)) {
        await tx.paperOrder.createMany({ data: batch, skipDuplicates: true });
      }
      orders = orderRows.length;
    } else {
      // Keep upsert semantics for incremental replays so a re-derived leg can
      // update its existing order instead of silently keeping stale fields.
      for (const row of orderRows) {
        await tx.paperOrder.upsert({
          where: {
            signalId_code_side: {
              signalId: row.signalId,
              code: row.code,
              side: row.side,
            },
          },
          update: row,
          create: row,
        });
        orders += 1;
      }
    }

    // Reconcile derived rows: a parser change or a re-classification can make
    // an order disappear from the replay. Without this delete the stale order
    // keeps showing in the audit view although the rebuilt snapshot no longer
    // contains it.
    //
    // Deliberately narrow: only orders whose signal falls inside this replay
    // window and was produced by the current parser version. The PaperSignal
    // rows themselves are never deleted (they are the audit trace), and a
    // shorter replay window cannot touch orders from a longer earlier run.
    const replayStart = windowStart;
    const keptOrderKeys = simulation.orders
      .filter((order) => order.leg.signalAt != null)
      .map((order) => order.orderKey);
    // Stale-order cleanup must span every parser version, not just the current
    // one: an order written under an older rule keeps an outdated fillPrice even
    // after the desk re-derives the leg. Delete by channel+window regardless of
    // the parser version that produced the row.
    const inWindowSignals = fullRebuild
      ? []
      : await tx.paperSignal.findMany({
          where: {
            channelId,
            signalAt: { gte: replayStart, lte: asOf },
          },
          select: { id: true },
        });
    if (!fullRebuild && simulation.orders.length === 0 && inWindowSignals.length > 0) {
      const priorFills = await tx.paperOrder.count({
        where: {
          channelId,
          status: "filled",
          signalId: { in: inWindowSignals.map((row) => row.id) },
        },
      });
      if (priorFills > 0) {
        throw new Error(
          `paper rebuild produced 0 legs over ${priorFills} existing fills; refusing to commit empty wipe`,
        );
      }
    }
    if (inWindowSignals.length > 0) {
      await tx.paperOrder.deleteMany({
        where: {
          channelId,
          signalId: { in: inWindowSignals.map((row) => row.id) },
          ...(keptOrderKeys.length > 0 ? { orderKey: { notIn: keptOrderKeys } } : {}),
        },
      });
    }

    // Rebuild the account snapshot; a crash cannot leave a channel empty.
    if (!fullRebuild) {
      await tx.paperPosition.deleteMany({ where: { channelId } });
      await tx.paperLot.deleteMany({ where: { channelId } });
      await tx.paperTrade.deleteMany({ where: { channelId } });
    }
    if (simulation.openLots.length > 0) {
      await tx.paperLot.createMany({
        data: simulation.openLots.map((lot) => ({
          channelId,
          code: lot.code,
          name: lot.name,
          qty: lot.qty,
          entryPrice: lot.entryPrice,
          entryFeeRemaining: lot.entryFeeRemaining,
          entryAt: lot.entryAt,
          orderKey: lot.orderKey ?? `${channelId}|orphan-lot|${lot.code}|${lot.entryAt.toISOString()}`,
          updatedAt: asOf,
        })),
        skipDuplicates: true,
      });
    }
    if (simulation.closed.length > 0) {
      await tx.paperTrade.createMany({
        data: simulation.closed.map((trade) => ({
          channelId,
          code: trade.code,
          name: trade.name,
          qty: trade.qty,
          entryPrice: trade.entryPrice,
          exitPrice: trade.exitPrice,
          grossPnl: trade.grossPnl,
          buyFee: trade.buyFee,
          sellFee: trade.sellFee,
          pnl: trade.pnl,
          entryAt: trade.entryAt,
          exitAt: trade.exitAt,
          entryOrderKey: trade.entryOrderKey ?? null,
          exitOrderKey: trade.exitOrderKey ?? null,
          tradeKey: `${trade.exitOrderKey ?? "?"}|${trade.entryOrderKey ?? "?"}|${trade.code}|${trade.entryAt.getTime()}`,
          updatedAt: asOf,
        })),
        skipDuplicates: true,
      });
    }
    if (simulation.positions.length > 0) {
      await tx.paperPosition.createMany({
        data: simulation.positions.map((position) => ({
          channelId,
          code: position.code,
          name: position.name,
          qty: position.qty,
          avgCost: position.avgCost,
          lastPrice: position.lastPrice,
          updatedAt: asOf,
        })),
      });
    }

    // The replay always computes the channel's complete NAV snapshot. Replacing
    // the series in two statements avoids one database round trip per trading
    // date, which was the dominant cause of interactive-transaction expiry.
    await tx.paperNav.deleteMany({ where: { channelId } });
    if (simulation.nav.length > 0) {
      await tx.paperNav.createMany({
        data: simulation.nav.map((point) => ({
          channelId,
          tradingDate: point.tradingDate,
          cash: point.cash,
          marketValue: point.marketValue,
          totalValue: point.totalValue,
          dayPnl: point.dayPnl,
          cumPnl: point.cumPnl,
          positionCount: point.positionCount,
        })),
      });
    }

    if (fullRebuild) {
      // The full path deleted this channel's scores above, so insert once in
      // bounded batches. The incremental path keeps upserts: blindly inserting
      // there would fail on an existing (channel, window) row and deleting would
      // erase windows outside the current replay.
      await tx.paperScore.createMany({
        data: simulation.scores.map((score) => ({
          channelId,
          windowDays: score.windowDays,
          trades: score.trades,
          wins: score.wins,
          winRate: score.winRate,
          profitFactor: score.profitFactor,
          expectancy: score.expectancy,
          maxDrawdown: score.maxDrawdown,
          totalPnl: score.totalPnl,
          orphanSells: score.orphanSells,
          rankable: score.rankable,
          updatedAt: asOf,
        })),
      });
    } else {
      for (const score of simulation.scores) {
        await tx.paperScore.upsert({
          where: { channelId_windowDays: { channelId, windowDays: score.windowDays } },
          update: {
            trades: score.trades,
            wins: score.wins,
            winRate: score.winRate,
            profitFactor: score.profitFactor,
            expectancy: score.expectancy,
            maxDrawdown: score.maxDrawdown,
            totalPnl: score.totalPnl,
            orphanSells: score.orphanSells,
            rankable: score.rankable,
            updatedAt: asOf,
          },
          create: {
            channelId,
            windowDays: score.windowDays,
            trades: score.trades,
            wins: score.wins,
            winRate: score.winRate,
            profitFactor: score.profitFactor,
            expectancy: score.expectancy,
            maxDrawdown: score.maxDrawdown,
            totalPnl: score.totalPnl,
            orphanSells: score.orphanSells,
            rankable: score.rankable,
            updatedAt: asOf,
          },
        });
      }
    }

    // Declared-holding snapshots (#55): reconcile 持仓总结 against the book
    // this replay just wrote. Default dry_run - the report is persisted and
    // the book is untouched; auto_close is an explicit per-channel opt-in.
    const channelContext = await tx.channel.findUnique({
      where: { id: channelId },
      select: { signalContextVersion: true, holdingsReconcilePolicy: true },
    });
    if (channelContext) {
      await persistHoldingsSnapshots({
        tx,
        channelId,
        signalContextVersion: channelContext.signalContextVersion,
        parserVersion: PARSER_VERSION,
        policyValue: channelContext.holdingsReconcilePolicy,
        start: windowStart,
        end: asOf,
        deskPositions: simulation.positions.map((position) => ({
          code: position.code,
          name: position.name,
          qty: position.qty,
        })),
      });
    }
  }, {
    timeout: PAPER_PERSIST_TRANSACTION_TIMEOUT_MS,
    maxWait: PAPER_PERSIST_TRANSACTION_MAX_WAIT_MS,
  });

  return {
    signals,
    orders,
    rejections: rejectedSignals,
    lots: simulation.openLots.length,
    trades: simulation.closed.length,
  };
}

/**
 * Replay `paperStart` through `asOf` and write the account snapshot
 * idempotently. The market memo spans all batches so repeated symbols are
 * fetched once per run.
 */
export async function runPaperDesk(options: RunPaperDeskOptions = {}): Promise<PaperDeskResult> {
  const startedAt = new Date();
  const startedMs = Date.now();
  const provider = options.provider ?? defaultMarketProvider;
  const asOf = options.asOf ?? startedAt;
  // A context-changing rebuild is not allowed to claim "full" while silently
  // replaying only the rolling backfill window. Start at the beginning of the
  // available history unless the caller explicitly supplies a narrower start.
  const paperStart = options.paperStart
    ?? new Date(asOf.getTime() - PAPER_BACKFILL_DAYS * 86_400_000);
  const write = options.write ?? true;
  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? 4)));

  // Load stats are captured here so the job report can state exactly how much
  // anchorless history was covered instead of implying a full scan.
  let loadStats: Required<PaperLoadStats> = {
    anchorlessCandidates: 0,
    anchorlessLoaded: 0,
    anchorlessTruncated: 0,
    anchorlessPoolSaturated: false,
  };
  const rejectedSignals: PaperRejectedIntent[] = [];
  const deps: PaperTradeLegDependencies = {
    ...(options.deps ?? {}),
    // 候选旁路表（#130）与模拟盘写入同开关：write=false 时只计算不落库。
    recordCandidates: options.deps?.recordCandidates ?? write,
    onRejected: (rejection) => {
      rejectedSignals.push(rejection);
      options.deps?.onRejected?.(rejection);
    },
    onLoadStats: (stats) => {
      loadStats = { ...loadStats, ...stats };
      options.deps?.onLoadStats?.(stats);
    },
  };

  const loadStartedMs = Date.now();
  const legs = await collectTradeLegs(
    {
      start: paperStart,
      end: asOf,
      ...(options.channelIds ? { channelIds: [...options.channelIds] } : {}),
    },
    deps,
  );
  const loadMs = Date.now() - loadStartedMs;

  // Seed every eligible channel, not just the ones that produced legs. A
  // channel whose KOL said nothing actionable in the window must still be
  // replayed so its scores are published as an explicit zero, instead of
  // keeping last week's numbers forever.
  const loadChannelIds = options.deps?.loadActiveChannelIds ?? loadEligibleChannelIds;
  const eligibleChannelIds = await loadChannelIds(
    options.channelIds && options.channelIds.length > 0 ? options.channelIds : undefined,
  );
  const byChannel = new Map<string, PaperTradeLeg[]>();
  const rejectionsByChannel = new Map<string, PaperRejectedIntent[]>();
  for (const channelId of eligibleChannelIds) byChannel.set(channelId, []);
  for (const leg of legs) {
    const list = byChannel.get(leg.channelId);
    if (list) list.push(leg);
    else byChannel.set(leg.channelId, [leg]);
  }
  for (const rejection of rejectedSignals) {
    const list = rejectionsByChannel.get(rejection.channelId);
    if (list) list.push(rejection);
    else rejectionsByChannel.set(rejection.channelId, [rejection]);
  }

  const result: PaperDeskResult = {
    channels: 0,
    legs: legs.length,
    signalsWritten: 0,
    rejectedSignals: rejectedSignals.length,
    rejectedSignalsWritten: 0,
    ordersWritten: 0,
    filled: 0,
    rejected: 0,
    orphanSells: 0,
    closedTrades: 0,
    openLots: 0,
    skippedNoAnchor: 0,
    anchorlessCandidates: 0,
    anchorlessLoaded: 0,
    anchorlessTruncated: 0,
    anchorlessPoolSaturated: false,
    rejectedNoQuote: 0,
    timings: { load: 0, simulate: 0, persist: 0, total: 0 },
    startedAt: startedAt.toISOString(),
    finishedAt: startedAt.toISOString(),
  };

  const memo = createMarketMemo(provider);
  const simulateStartedMs = Date.now();
  let persistMs = 0;
  for (const batch of chunked([...byChannel.entries()], concurrency)) {
    const simulations = await Promise.all(
      batch.map(([channelId, channelLegs]) =>
        simulateChannelLegs(channelId, channelLegs, provider, {
          asOf,
          memo,
          windowStart: paperStart,
          rejections: rejectionsByChannel.get(channelId) ?? [],
        }),
      ),
    );
    for (const simulation of simulations) {
      result.channels += 1;
      result.filled += simulation.orders.filter((order) => order.status === "filled").length;
      result.rejected += simulation.orders.filter((order) => order.status !== "filled").length;
      result.orphanSells += simulation.orphanSellCount;
      result.closedTrades += simulation.closed.length;
      result.openLots += simulation.openLots.length;
      result.skippedNoAnchor += simulation.orders.filter((order) => order.status === "rejected_no_anchor").length;
      result.rejectedNoQuote += simulation.orders.filter((order) => order.status === "rejected_no_quote").length;

      if (write) {
        const persistStartedMs = Date.now();
        const persisted = await persistChannel(
          simulation,
          asOf,
          paperStart,
          rejectionsByChannel.get(simulation.channelId) ?? [],
          options.fullRebuild ?? false,
          options.assertPersistAllowed,
        );
        persistMs += Date.now() - persistStartedMs;
        result.signalsWritten += persisted.signals;
        result.ordersWritten += persisted.orders;
        result.rejectedSignalsWritten += persisted.rejections;
      }
    }
  }
  const simulateMs = Date.now() - simulateStartedMs - persistMs;

  result.anchorlessCandidates = loadStats.anchorlessCandidates;
  result.anchorlessLoaded = loadStats.anchorlessLoaded;
  result.anchorlessTruncated = loadStats.anchorlessTruncated;
  result.anchorlessPoolSaturated = loadStats.anchorlessPoolSaturated;
  result.skippedNoAnchor = rejectedSignals.filter(
    (rejection) => rejection.reason === "rejected_no_anchor",
  ).length;

  result.timings = {
    load: loadMs,
    // Persistence runs inside the simulation loop; report only the pure compute
    // slice so a slow DB write does not look like slow price simulation.
    simulate: Math.max(0, simulateMs),
    persist: persistMs,
    // Measure after finishedAt so total = load + simulate + persist + finish.
    total: 0,
  };
  result.finishedAt = new Date().toISOString();
  result.timings.total = Date.now() - startedMs;
  console.info("[paper-desk] run", {
    channels: result.channels,
    legs: result.legs,
    rejectedSignals: result.rejectedSignals,
    write,
    fullRebuild: options.fullRebuild ?? false,
    ...result.timings,
  });
  return result;
}
