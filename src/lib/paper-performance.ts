import type { PaperScoreboardWindow } from "@/lib/paper-scoreboard";

export const PAPER_PERFORMANCE_DEFAULT_LIMIT = 50;
export const PAPER_PERFORMANCE_MAX_LIMIT = 100;
export const PAPER_PERFORMANCE_WINDOWS = [30, 90] as const;
export type PaperPerformanceWindow = (typeof PAPER_PERFORMANCE_WINDOWS)[number];

export interface PaperPerformanceParams {
  days: PaperPerformanceWindow;
  limit: number;
  cursor: string | null;
}

export interface PaperPerformanceTrade {
  id: string;
  code: string;
  name: string;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  grossPnl: number;
  buyFee: number;
  sellFee: number;
  pnl: number;
  returnRate: number | null;
  entryAt: string;
  exitAt: string;
}

export interface PaperPerformancePosition {
  code: string;
  name: string;
  qty: number;
  avgCost: number;
  lastPrice: number | null;
  unrealizedPnl: number | null;
  returnRate: number | null;
  openedAt: string | null;
  lastEntryAt: string | null;
  entryBatches: number;
  updatedAt: string;
}

export interface PaperPerformanceUnfilledSellIntent {
  id: string;
  code: string;
  name: string;
  status: string;
  rejectReason: string | null;
  createdAt: string;
  anchorAt: string | null;
}

export interface PaperSellOrderSnapshot {
  id: string;
  code: string;
  name: string;
  side: string;
  status: string;
  rejectReason: string | null;
  createdAt: Date;
  anchorAt: Date | null;
}

export interface PaperPositionEntryTiming {
  openedAt: Date;
  lastEntryAt: Date;
  entryBatches: number;
}

export interface PaperPerformanceSummary {
  windowDays: PaperPerformanceWindow;
  trades: number;
  wins: number;
  winRate: number | null;
  totalGrossPnl: number;
  totalBuyFees: number;
  totalSellFees: number;
  totalFees: number;
  totalPnl: number;
  averagePnl: number | null;
  largestWin: number | null;
  largestLoss: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  maxDrawdown: number | null;
  orphanSells: number;
  filledOrders: number;
  rejectedOrders: number;
  rankable: boolean;
  rank: number | null;
  updatedAt: string | null;
}

export interface PaperHoldingsReportEntry {
  code: string;
  name: string;
  action: "close" | "diverge_missing" | "diverge_extra" | "match";
  deskQty: number;
  note: string;
}

export interface PaperHoldingsSnapshotView {
  id: string;
  sessionDate: string;
  policy: string;
  signalAt: string | null;
  /** Names the KOL declared they still hold. */
  holdings: Array<{ code: string; name: string }>;
  /** Names the KOL declared closed. */
  closed: Array<{ code: string; name: string }>;
  /** Names that could not be resolved to a unique code. */
  unresolvedNames: string[];
  /** Codes actually closed by this snapshot (empty under dry_run). */
  appliedCloses: string[];
  /** Divergence report produced against the desk book. */
  report: {
    toClose: PaperHoldingsReportEntry[];
    divergeMissing: PaperHoldingsReportEntry[];
    divergeExtra: PaperHoldingsReportEntry[];
    matches: number;
  };
}

/** One confirmed trading signal on the channel (digest- or override-confirmed). */
export interface PaperConfirmedSignal {
  id: string;
  messageId: string;
  side: "buy" | "sell";
  code: string | null;
  name: string | null;
  content: string;
  signalAt: string;
  /** How the signal earned confirmation. */
  confirmation: "digest_confirmed" | "manual_override";
  /** The operator's override kind, when one exists. */
  override: string | null;
}

export interface PaperPerformanceResponse {
  channelId: string;
  channelName: string;
  summary: PaperPerformanceSummary;
  trades: PaperPerformanceTrade[];
  openPositions: PaperPerformancePosition[];
  unfilledSellIntents: PaperPerformanceUnfilledSellIntent[];
  holdingsSnapshots: PaperHoldingsSnapshotView[];
  confirmedSignals: PaperConfirmedSignal[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface PaperPerformanceCursor {
  exitAt: Date;
  id: string;
}

function clampInteger(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

export function normalizePaperPerformanceParams(
  searchParams: Pick<URLSearchParams, "get">,
): PaperPerformanceParams {
  const days = Number(searchParams.get("days")) === 90 ? 90 : 30;
  const limit = clampInteger(
    searchParams.get("limit"),
    PAPER_PERFORMANCE_DEFAULT_LIMIT,
    1,
    PAPER_PERFORMANCE_MAX_LIMIT,
  );
  const cursor = searchParams.get("cursor")?.trim() || null;
  return { days, limit, cursor };
}

export function paperPerformanceCutoff(asOf: Date, windowDays: number): Date {
  return new Date(asOf.getTime() - windowDays * 86_400_000);
}

export function paperPnlFromParts(
  entryPrice: number,
  exitPrice: number,
  qty: number,
  buyFee: number,
  sellFee: number,
): { grossPnl: number; pnl: number } | null {
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(exitPrice) ||
    !Number.isFinite(qty) ||
    !Number.isFinite(buyFee) ||
    !Number.isFinite(sellFee) ||
    qty <= 0
  ) {
    return null;
  }
  const grossPnl = (exitPrice - entryPrice) * qty;
  return { grossPnl, pnl: grossPnl - buyFee - sellFee };
}

/** Return on the cash actually committed to the buy, including its fee. */
export function paperTradeReturnRate(
  entryPrice: number,
  qty: number,
  buyFee: number,
  pnl: number,
): number | null {
  const cost = entryPrice * qty + buyFee;
  if (!Number.isFinite(cost) || cost <= 0 || !Number.isFinite(pnl)) return null;
  return pnl / cost;
}

export function paperPositionReturnRate(
  avgCost: number,
  lastPrice: number | null,
): number | null {
  if (lastPrice == null || !Number.isFinite(avgCost) || avgCost <= 0 || !Number.isFinite(lastPrice)) {
    return null;
  }
  return (lastPrice - avgCost) / avgCost;
}

export function paperPositionUnrealizedPnl(
  qty: number,
  avgCost: number,
  lastPrice: number | null,
): number | null {
  if (
    lastPrice == null ||
    !Number.isFinite(qty) ||
    qty <= 0 ||
    !Number.isFinite(avgCost) ||
    !Number.isFinite(lastPrice)
  ) {
    return null;
  }
  return (lastPrice - avgCost) * qty;
}

/** Summarise the open FIFO lots that make up one aggregate position. */
export function summarizePaperPositionEntries(
  lots: ReadonlyArray<{ code: string; entryAt: Date }>,
): Map<string, PaperPositionEntryTiming> {
  const timings = new Map<string, PaperPositionEntryTiming>();
  for (const lot of lots) {
    const current = timings.get(lot.code);
    if (!current) {
      timings.set(lot.code, {
        openedAt: lot.entryAt,
        lastEntryAt: lot.entryAt,
        entryBatches: 1,
      });
      continue;
    }
    timings.set(lot.code, {
      openedAt:
        lot.entryAt.getTime() < current.openedAt.getTime() ? lot.entryAt : current.openedAt,
      lastEntryAt:
        lot.entryAt.getTime() > current.lastEntryAt.getTime() ? lot.entryAt : current.lastEntryAt,
      entryBatches: current.entryBatches + 1,
    });
  }
  return timings;
}

/**
 * Show non-filled sell orders that explain why an open position is still held.
 * Orphan sells and orders for stocks with no current position stay out of this
 * position-level disclosure; they are represented by the orphan-sell summary.
 */
export function summarizeUnfilledSellIntents(
  orders: ReadonlyArray<PaperSellOrderSnapshot>,
  openPositions: ReadonlyMap<string, Date | null>,
): PaperPerformanceUnfilledSellIntent[] {
  const latestByCode = new Map<
    string,
    PaperPerformanceUnfilledSellIntent & { createdAtMs: number }
  >();

  for (const order of orders) {
    if (
      order.side !== "sell" ||
      order.status === "filled" ||
      order.status === "rejected_no_position" ||
      !openPositions.has(order.code)
    ) {
      continue;
    }
    const createdAtMs = order.createdAt.getTime();
    if (!Number.isFinite(createdAtMs)) continue;
    const openedAt = openPositions.get(order.code);
    if (openedAt && createdAtMs < openedAt.getTime()) continue;
    const current = latestByCode.get(order.code);
    if (current && current.createdAtMs >= createdAtMs) continue;
    latestByCode.set(order.code, {
      id: order.id,
      code: order.code,
      name: order.name,
      status: order.status,
      rejectReason: order.rejectReason,
      createdAt: order.createdAt.toISOString(),
      anchorAt: order.anchorAt?.toISOString() ?? null,
      createdAtMs,
    });
  }

  return [...latestByCode.values()]
    .sort((left, right) => right.createdAtMs - left.createdAtMs)
    .map((intent) => ({
      id: intent.id,
      code: intent.code,
      name: intent.name,
      status: intent.status,
      rejectReason: intent.rejectReason,
      createdAt: intent.createdAt,
      anchorAt: intent.anchorAt,
    }));
}

export function scoreWindowForDays<T extends Pick<PaperScoreboardWindow, "windowDays">>(
  windows: readonly T[],
  windowDays: number,
): T | null {
  return windows.find((window) => window.windowDays === windowDays) ?? null;
}

export function encodePaperPerformanceCursor(cursor: PaperPerformanceCursor): string {
  return Buffer.from(JSON.stringify([cursor.exitAt.getTime(), cursor.id]), "utf8").toString(
    "base64url",
  );
}

export function decodePaperPerformanceCursor(raw: string | null): PaperPerformanceCursor | null {
  if (!raw || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [exitAtMs, id] = parsed;
    if (
      typeof exitAtMs !== "number" ||
      !Number.isSafeInteger(exitAtMs) ||
      exitAtMs < 0 ||
      typeof id !== "string" ||
      id.length === 0 ||
      id.length > 80
    ) {
      return null;
    }
    return { exitAt: new Date(exitAtMs), id };
  } catch {
    return null;
  }
}
