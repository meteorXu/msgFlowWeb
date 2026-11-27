import { prisma } from "@/lib/db";
import { findStocksInText } from "@/lib/stock-names";
import { extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import { SIGNAL_RULE_VERSION, type TradingAction } from "@/lib/trading-signal";

/**
 * 模拟盘成交引擎。
 *
 * 目标：把「群里一句买卖」变成一条可审计、可复算的成交流水。
 * 三条不可变的约定：
 *   1. 信号快照不覆盖 —— 规则改版只追加 parserVersion，历史结论不被重写。
 *   2. 成交价一律取**信号之后**的行情，绝不使用信号本身的 K 线（避免未来函数）。
 *   3. 不可成交必须显式落库（涨停买不进 / 停牌 / 无持仓卖出），不许静默跳过。
 */

/** 每个频道独立一个 200 万虚拟账户。 */
export const INITIAL_CAPITAL = 2_000_000;
/** 单笔固定名义金额。 */
export const ORDER_NOTIONAL = 100_000;
/** 单笔上限：不超过当前总资产的 30%。 */
export const MAX_POSITION_RATIO = 0.3;
/** A 股双边佣金（万三，最低 5 元）+ 卖出印花税千一。 */
const COMMISSION_RATE = 0.0003;
const MIN_COMMISSION = 5;
const STAMP_DUTY_RATE = 0.001;
/** 评分样本下限：不足 10 笔不参与排名。 */
export const MIN_TRADES_FOR_RANKING = 10;
/** 命中该版本时，信号快照可以复用，不重算。 */
export const PARSER_VERSION = SIGNAL_RULE_VERSION;

export type OrderSide = "buy" | "sell";

export type OrderStatus =
  | "filled"
  | "rejected_limit_up"
  | "rejected_limit_down"
  | "rejected_suspended"
  | "rejected_no_quote"
  | "rejected_no_position"
  | "rejected_risk_cap"
  | "rejected_insufficient_cash"
  | "rejected_lot"
  /** Source row has no trustworthy ingestedAt; we refuse to invent a price anchor. */
  | "rejected_no_anchor"
  /** Bar has no measured high/low, so limit locking cannot be proven either way. */
  | "rejected_unverifiable_limit";

export interface MinuteBar {
  /** YYYY-MM-DD HH:mm（北京时间） */
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  /**
   * 是否带真实 high/low。5 分钟 K 线自带，为 true；
   * 退化为单一价（日线收盘近似）时为 false，封板无法证明，按不可验证拒单。
   */
  ohlcComplete: boolean;
}

export interface FillPlan {
  side: OrderSide;
  qty: number;
  fillPrice: number;
  fee: number;
  status: OrderStatus;
}

/** 一手 100 股，买入必须整手；卖出允许零股（清仓时会出现）。 */
export function roundLotShares(side: OrderSide, rawShares: number): number {
  const safe = Number.isFinite(rawShares) ? Math.max(0, Math.floor(rawShares)) : 0;
  if (side === "sell") return safe;
  return Math.floor(safe / 100) * 100;
}

export function computeFee(side: OrderSide, notional: number): number {
  if (!Number.isFinite(notional) || notional <= 0) return 0;
  const commission = Math.max(notional * COMMISSION_RATE, MIN_COMMISSION);
  const stampDuty = side === "sell" ? notional * STAMP_DUTY_RATE : 0;
  return Math.round((commission + stampDuty) * 100) / 100;
}

/**
 * 涨跌停幅度。北交所 30%，ST 5%，其余 10%；创业板/科创板 20%。
 * 代码前缀是唯一可靠依据 —— 名称里的 ST 可能被清洗掉。
 */
export function priceLimitRatio(code: string, name: string): number {
  const isST = /^\*?ST/i.test(name ?? "");
  if (isST) return 0.05;
  if (/^(4|8|920)/.test(code)) return 0.3;
  if (/^(30|688|689)/.test(code)) return 0.2;
  return 0.1;
}

/**
 * 用「昨收 + 今日分钟线」判断这根 K 线是否已被封死。
 *
 * 只有一种情况买不进：整根 K 线都贴在涨停价（low === 涨停价）。
 * 盘中打开过涨停（low < 涨停价）是能成交的，不能一刀切。
 */
export function isLimitLocked(
  bar: MinuteBar,
  prevClose: number,
  ratio: number,
  side: OrderSide,
): boolean {
  // Without measured high/low we cannot tell a sealed board from an intraday
  // reopen. Refuse to guess: the caller rejects the order as unverifiable.
  if (!bar.ohlcComplete) return false;
  if (!Number.isFinite(prevClose) || prevClose <= 0) return false;
  const limitUp = Math.round(prevClose * (1 + ratio) * 100) / 100;
  const limitDown = Math.round(prevClose * (1 - ratio) * 100) / 100;
  if (side === "buy") return bar.low >= limitUp - 0.001;
  return bar.high <= limitDown + 0.001;
}

/** 在给定分钟线里找信号之后的第一根 K 线。 */
export function pickNextBar(bars: MinuteBar[], afterLabel: string): MinuteBar | null {
  for (const bar of bars) {
    if (bar.time > afterLabel) return bar;
  }
  return null;
}

/**
 * 生成一笔成交计划。纯函数，不碰数据库，方便单测。
 *
 * 注意 qty 的推导顺序：先按名义金额算股数并取整手 → 再叠加 30% 仓位上限。
 */
export function planFill(params: {
  side: OrderSide;
  bar: MinuteBar | null;
  prevClose: number;
  code: string;
  name: string;
  availableShares: number;
  totalValue: number;
  /** Cost value already held in this code; counts against the 30% cap. */
  existingPositionValue?: number;
  /** Uncommitted cash; a buy may never drive the account negative. */
  availableCash?: number;
  openPriceFallback?: number | null;
}): FillPlan {
  const {
    side,
    bar,
    prevClose,
    code,
    name,
    availableShares,
    totalValue,
    existingPositionValue = 0,
    availableCash = Number.POSITIVE_INFINITY,
  } = params;

  if (!bar || !Number.isFinite(bar.open) || bar.open <= 0) {
    return { side, qty: 0, fillPrice: 0, fee: 0, status: "rejected_no_quote" };
  }
  if (bar.volume <= 0) {
    return { side, qty: 0, fillPrice: 0, fee: 0, status: "rejected_suspended" };
  }

  const ratio = priceLimitRatio(code, name);
  // A trends2 bar carries one price per minute, so high/low are not measured.
  // Inside the limit band that is harmless: the bar provably is not sealed.
  // At/over the limit it is not: we cannot tell a sealed board from an
  // intraday reopen, so the order must surface as unverifiable.
  if (!bar.ohlcComplete && Number.isFinite(prevClose) && prevClose > 0) {
    const limitUp = Math.round(prevClose * (1 + ratio) * 100) / 100;
    const limitDown = Math.round(prevClose * (1 - ratio) * 100) / 100;
    const atLimit = side === "buy" ? bar.open >= limitUp - 0.001 : bar.open <= limitDown + 0.001;
    if (atLimit) {
      return {
        side,
        qty: 0,
        fillPrice: bar.open,
        fee: 0,
        status: "rejected_unverifiable_limit",
      };
    }
  }
  if (isLimitLocked(bar, prevClose, ratio, side)) {
    return {
      side,
      qty: 0,
      fillPrice: bar.open,
      fee: 0,
      status: side === "buy" ? "rejected_limit_up" : "rejected_limit_down",
    };
  }

  if (side === "sell") {
    if (availableShares <= 0) {
      return { side, qty: 0, fillPrice: bar.open, fee: 0, status: "rejected_no_position" };
    }
    const qty = roundLotShares("sell", availableShares);
    if (qty <= 0) {
      return { side, qty: 0, fillPrice: bar.open, fee: 0, status: "rejected_lot" };
    }
    const notional = qty * bar.open;
    return { side, qty, fillPrice: bar.open, fee: computeFee("sell", notional), status: "filled" };
  }

  const targetShares = roundLotShares("buy", ORDER_NOTIONAL / bar.open);
  // The cap applies to the total holding in one code, not just this order.
  const capNotional = Math.max(
    0,
    totalValue * MAX_POSITION_RATIO - Math.max(0, existingPositionValue),
  );
  const capShares = roundLotShares("buy", capNotional / bar.open);
  let qty = Math.min(targetShares, capShares);

  if (qty <= 0) {
    return { side, qty: 0, fillPrice: bar.open, fee: 0, status: "rejected_risk_cap" };
  }

  // Commission is charged on top of notional. Reduce by board lots until the
  // whole debit fits, otherwise a nominal 100k order can overdraw a nearly
  // exhausted account by a few yuan.
  while (qty > 0) {
    const notional = qty * bar.open;
    const fee = computeFee("buy", notional);
    if (notional + fee <= availableCash + 0.005) {
      return { side, qty, fillPrice: bar.open, fee, status: "filled" };
    }
    qty -= 100;
  }
  return { side, qty: 0, fillPrice: bar.open, fee: 0, status: "rejected_insufficient_cash" };
}

/** 把一条消息切成 N 个交易意图（每股一条）。解析不出标的的返回空数组。 */
export function sliceIntents(content: string): { code: string; name: string }[] {
  // ETFs are deliberately outside the first paper-trading release: the shared
  // stock dictionary is a stock universe and must not be trusted to exclude
  // them forever. Filter by exchange code prefixes as a second guard.
  return findStocksInText(content)
    .filter((hit) => !isEtfCode(hit.code))
    .map((hit) => ({ code: hit.code, name: hit.name }));
}

export function isEtfCode(code: string): boolean {
  return /^(51|52|56|58|59|15[89])/.test(code);
}

export interface PaperTradeLeg {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  /** ingestedAt anchor, or null when the source row has no trustworthy anchor. */
  signalAt: Date | null;
  action: TradingAction;
  code: string;
  name: string;
  parserVersion: string;
  /** True when signalAt is missing; the order must surface as rejected_no_anchor. */
  anchorMissing: boolean;
}

/**
 * 记账：把「买入腿」和「卖出腿」按频道、按标的串成持仓流。
 *
 * 孤儿卖出（没有对应持仓）单独计数，不进盈亏 —— 它暴露的是
 * 「标的没解析出来 / 上一笔买入漏判 / 假阳性股票名」这类上游问题。
 */
export interface LedgerEntry {
  channelId: string;
  code: string;
  name: string;
  /** Stable identity of the order that produced this entry. */
  orderKey?: string;
  side: OrderSide;
  qty: number;
  price: number;
  fee: number;
  at: Date;
  orphan?: boolean;
}

export interface ClosedTrade {
  channelId: string;
  code: string;
  name: string;
  qty: number;
  entryPrice: number;
  exitPrice: number;
  grossPnl: number;
  buyFee: number;
  sellFee: number;
  pnl: number;
  entryAt: Date;
  exitAt: Date;
  entryOrderKey?: string;
  exitOrderKey?: string;
}

export interface LedgerResult {
  closed: ClosedTrade[];
  orphans: LedgerEntry[];
  openLots: Map<string, OpenLot[]>;
}

export interface OpenLot {
  qty: number;
  avgCost: number;
  name: string;
  entryAt: Date;
  entryFeeRemaining: number;
  entryOrderKey?: string;
}

/**
 * 用 FIFO 平仓。同一标的多次加仓会形成多笔 lot，
 * 卖出时按先进先出逐笔结算，这样每笔盈亏都能对回原始信号。
 */
export function buildLedger(entries: LedgerEntry[]): LedgerResult {
  const lots = new Map<string, OpenLot[]>();
  const closed: ClosedTrade[] = [];
  const orphans: LedgerEntry[] = [];

  for (const entry of entries) {
    const key = `${entry.channelId}|${entry.code}`;
    const queue = lots.get(key) ?? [];

    if (entry.side === "buy") {
      queue.push({
        qty: entry.qty,
        avgCost: entry.price,
        name: entry.name,
        entryAt: entry.at,
        entryFeeRemaining: entry.fee,
        ...(entry.orderKey ? { entryOrderKey: entry.orderKey } : {}),
      });
      lots.set(key, queue);
      continue;
    }

    let remaining = entry.qty;
    const requestedQty = entry.qty;
    const totalAvailable = queue.reduce((sum, lot) => sum + lot.qty, 0);
    if (totalAvailable <= 0) {
      orphans.push({ ...entry, orphan: true });
      continue;
    }
    // 卖出量超过持仓的部分同样算孤儿腿，按比例分摊到已有平仓里会失真
    const sellable = Math.min(remaining, totalAvailable);
    if (remaining > sellable) {
      const orphanQty = remaining - sellable;
      orphans.push({
        ...entry,
        qty: orphanQty,
        fee: requestedQty > 0 ? entry.fee * (orphanQty / requestedQty) : 0,
        orphan: true,
      });
    }

    let cursor = 0;
    while (remaining > 0 && cursor < queue.length) {
      const lot = queue[cursor]!;
      const take = Math.min(remaining, lot.qty);
      if (take > 0) {
        const buyFee = lot.entryFeeRemaining * (take / lot.qty);
        const sellFee = requestedQty > 0 ? entry.fee * (take / requestedQty) : 0;
        closed.push({
          channelId: entry.channelId,
          code: entry.code,
          name: lot.name || entry.name,
          qty: take,
          entryPrice: lot.avgCost,
          exitPrice: entry.price,
          grossPnl: (entry.price - lot.avgCost) * take,
          buyFee,
          sellFee,
          pnl: (entry.price - lot.avgCost) * take - buyFee - sellFee,
          entryAt: lot.entryAt,
          exitAt: entry.at,
          ...(lot.entryOrderKey ? { entryOrderKey: lot.entryOrderKey } : {}),
          ...(entry.orderKey ? { exitOrderKey: entry.orderKey } : {}),
        });
        lot.qty -= take;
        lot.entryFeeRemaining -= buyFee;
        remaining -= take;
      }
      if (lot.qty <= 0) cursor += 1;
      else break;
    }
    lots.set(key, queue.filter((lot) => lot.qty > 0));
  }

  return { closed, orphans, openLots: lots };
}

export interface ScoreSummary {
  trades: number;
  wins: number;
  winRate: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  totalPnl: number;
  /** 不足 10 笔时不给排名资格。 */
  rankable: boolean;
}

/**
 * 记分卡。胜率用 Wilson 下界做收缩，避免「3 笔全对 = 100%」排第一。
 * 这里返回原始值 + 是否够样本量，收缩放到展示层，便于同时看两组数。
 */
export function scoreClosedTrades(closed: ClosedTrade[]): ScoreSummary {
  const trades = closed.length;
  const wins = closed.filter((trade) => trade.pnl > 0).length;
  const grossWin = closed.filter((t) => t.pnl > 0).reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(closed.filter((t) => t.pnl < 0).reduce((s, t) => s + t.pnl, 0));
  const totalPnl = closed.reduce((s, t) => s + t.pnl, 0);

  return {
    trades,
    wins,
    winRate: trades > 0 ? wins / trades : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0,
    expectancy: trades > 0 ? totalPnl / trades : null,
    totalPnl,
    rankable: trades >= MIN_TRADES_FOR_RANKING,
  };
}

/**
 * One logical source message, already resolved to the fields the desk needs.
 *
 * `signalAt` is always the **ingestedAt** anchor: the instant the crawler
 * delivered the message. Publication time (createdAt/messageCreatedAt) is never
 * used as a price anchor. `anchorMissing` marks rows without a trustworthy
 * anchor so they surface as `rejected_no_anchor` instead of silently vanishing.
 */
export interface PaperSourceMessage {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  content: string;
  ocrTexts: readonly string[];
  signalAt: Date | null;
  anchorMissing: boolean;
}

/** Ledger action as it appears in SignalClassification.action (null = none). */
export type LedgerAction = TradingAction | null;

export interface PaperLoadStats {
  /** Anchorless rows that matched the source query before limiting. */
  anchorlessCandidates: number;
  /** Anchorless rows actually resolved, across live and archive tables. */
  anchorlessLoaded: number;
  /** Candidates skipped because the bounded anchorless sample was full. */
  anchorlessTruncated: number;
  /** True when every loaded anchorless row was actually consumed. */
  anchorlessPoolSaturated: boolean;
}

export interface PaperTradeLegDependencies {
  loadActiveChannelIds?: (channelIds?: readonly string[]) => Promise<string[]>;
  loadMessages?: (params: {
    start: Date;
    end: Date;
    channelIds: readonly string[];
    onLoadStats?: (stats: PaperLoadStats) => void;
  }) => Promise<PaperSourceMessage[]>;
  /** Coverage counters for the bounded anchorless scan. */
  onLoadStats?: (stats: PaperLoadStats) => void;
  /**
   * Per-message decision source. Defaults to the durable classification ledger
   * plus the human override layer. Tests inject a fake runner.
   */
  resolveDecisions?: (params: {
    rows: readonly PaperSourceMessage[];
    ruleVersion: string;
  }) => Promise<Map<string, LedgerAction>>;
}

export async function loadEligibleChannelIds(channelIds?: readonly string[]): Promise<string[]> {
  if (channelIds && channelIds.length === 0) return [];
  const rows = await prisma.channel.findMany({
    where: {
      isActive: true,
      isListed: true,
      category: null,
      ...(channelIds?.length ? { id: { in: [...channelIds] } } : {}),
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((row) => row.id);
}

const defaultLoadActiveChannelIds = loadEligibleChannelIds;

async function defaultLoadMessages(params: {
  start: Date;
  end: Date;
  channelIds: readonly string[];
  onLoadStats?: (stats: PaperLoadStats) => void;
}): Promise<PaperSourceMessage[]> {
  if (params.channelIds.length === 0) return [];
  const channelFilter = [...params.channelIds];
  const ANCHORLESS_SAMPLE_LIMIT = 500;
  const ANCHORLESS_POOL_LIMIT = 2_000;

  const [live, archived, anchorlessLive, anchorlessArchived] = await Promise.all([
    prisma.message.findMany({
      where: {
        channelId: { in: channelFilter },
        ingestedAt: { gte: params.start, lte: params.end },
      },
      select: {
        id: true,
        channelId: true,
        content: true,
        ingestedAt: true,
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    }),
    prisma.messageHistory.findMany({
      where: {
        channelId: { in: channelFilter },
        ingestedAt: { gte: params.start, lte: params.end },
      },
      select: {
        id: true,
        originalMessageId: true,
        channelId: true,
        content: true,
        ingestedAt: true,
        imagesJson: true,
      },
    }),
    prisma.message.findMany({
      where: {
        channelId: { in: channelFilter },
        ingestedAt: null,
      },
      orderBy: { createdAt: "desc" },
      take: ANCHORLESS_POOL_LIMIT + 1,
      select: {
        id: true,
        channelId: true,
        content: true,
        ingestedAt: true,
        createdAt: true,
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    }),
    prisma.messageHistory.findMany({
      where: {
        channelId: { in: channelFilter },
        ingestedAt: null,
      },
      orderBy: { messageCreatedAt: "desc" },
      take: ANCHORLESS_POOL_LIMIT + 1,
      select: {
        id: true,
        originalMessageId: true,
        channelId: true,
        content: true,
        ingestedAt: true,
        messageCreatedAt: true,
        imagesJson: true,
      },
    }),
  ]);

  const liveIds = new Set(live.map((row) => row.id));
  const rows: PaperSourceMessage[] = live.map((row) => ({
    sourceTable: "Message",
    sourceId: row.id,
    messageId: row.id,
    originalMessageId: null,
    channelId: row.channelId,
    content: row.content,
    ocrTexts: row.imagesList
      .map((image) => image.ocrText?.trim())
      .filter((text): text is string => Boolean(text)),
    signalAt: row.ingestedAt,
    anchorMissing: row.ingestedAt == null,
  }));

  for (const row of archived) {
    // The same logical message is still live: the live row owns it exactly once.
    if (liveIds.has(row.originalMessageId)) continue;
    rows.push({
      sourceTable: "MessageHistory",
      sourceId: row.id,
      messageId: null,
      originalMessageId: row.originalMessageId,
      channelId: row.channelId,
      content: row.content,
      ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
      signalAt: row.ingestedAt,
      anchorMissing: row.ingestedAt == null,
    });
  }

  const anchorlessLiveLimited = anchorlessLive.slice(0, ANCHORLESS_POOL_LIMIT);
  const anchorlessArchivedLimited = anchorlessArchived.slice(0, ANCHORLESS_POOL_LIMIT);
  const anchorlessLiveIds = new Set(anchorlessLiveLimited.map((row) => row.id));
  const anchorlessMerged: (PaperSourceMessage & { sortAt: Date })[] = [
    ...anchorlessLiveLimited.map((row) => ({
      sourceTable: "Message" as const,
      sourceId: row.id,
      messageId: row.id,
      originalMessageId: null,
      channelId: row.channelId,
      content: row.content,
      ocrTexts: row.imagesList
        .map((image) => image.ocrText?.trim())
        .filter((text): text is string => Boolean(text)),
      signalAt: null,
      anchorMissing: true,
      sortAt: row.createdAt,
    })),
    ...anchorlessArchivedLimited
      .filter((row) => !anchorlessLiveIds.has(row.originalMessageId))
      .map((row) => ({
        sourceTable: "MessageHistory" as const,
        sourceId: row.id,
        messageId: null,
        originalMessageId: row.originalMessageId,
        channelId: row.channelId,
        content: row.content,
        ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
        signalAt: null,
        anchorMissing: true,
        sortAt: row.messageCreatedAt,
      })),
  ].sort((a, b) => b.sortAt.getTime() - a.sortAt.getTime());
  const anchorlessLoaded = anchorlessMerged.slice(0, ANCHORLESS_SAMPLE_LIMIT);
  for (const row of anchorlessLoaded) {
    const { sortAt: _sortAt, ...source } = row;
    rows.push(source);
  }

  params.onLoadStats?.({
    anchorlessCandidates: anchorlessMerged.length,
    anchorlessLoaded: anchorlessLoaded.length,
    anchorlessTruncated: Math.max(0, anchorlessMerged.length - anchorlessLoaded.length),
    anchorlessPoolSaturated:
      anchorlessLive.length > ANCHORLESS_POOL_LIMIT || anchorlessArchived.length > ANCHORLESS_POOL_LIMIT,
  });

  return rows;
}

/**
 * Default decision resolver.
 *
 * The desk **consumes** the durable classification ledger plus the human
 * override layer; it never re-runs the rule engine itself. Reusing the ledger
 * guarantees that what an operator sees in the audit report is exactly what
 * the paper account trades.
 */
export async function resolveLedgerDecisions(params: {
  rows: readonly PaperSourceMessage[];
  ruleVersion: string;
}): Promise<Map<string, LedgerAction>> {
  const { rows, ruleVersion } = params;
  const decisions = new Map<string, LedgerAction>();
  if (rows.length === 0) return decisions;

  const logicalIds = [...new Set(rows.map((row) => row.originalMessageId ?? row.sourceId))];
  const liveSourceIds = [
    ...new Set(rows.filter((row) => row.sourceTable === "Message").map((row) => row.sourceId)),
  ];

  const [ledger, overrides] = await Promise.all([
    prisma.signalClassification.findMany({
      where: {
        ruleVersion,
        OR: [
          { sourceTable: "Message", sourceId: { in: logicalIds } },
          { sourceTable: "Message", sourceId: { in: liveSourceIds } },
          { sourceTable: "MessageHistory", sourceId: { in: logicalIds } },
          { originalMessageId: { in: logicalIds } },
        ],
      },
      select: {
        sourceTable: true,
        sourceId: true,
        messageId: true,
        originalMessageId: true,
        action: true,
      },
    }),
    prisma.signalOverride.findMany({
      where: { messageId: { in: logicalIds } },
      select: { messageId: true, kind: true },
    }),
  ]);

  const overrideByLogicalId = new Map<string, LedgerAction>();
  for (const row of overrides) {
    if (row.kind === "buy" || row.kind === "sell") {
      overrideByLogicalId.set(row.messageId, row.kind);
    } else {
      overrideByLogicalId.set(row.messageId, null);
    }
  }

  const byIdentity = new Map<string, LedgerAction>();
  for (const row of ledger) {
    const logicalId = row.originalMessageId ?? row.messageId ?? row.sourceId;
    byIdentity.set(`${row.sourceTable}|${row.sourceId}`, row.action as LedgerAction);
    if (logicalId && !byIdentity.has(`logical|${logicalId}`)) {
      byIdentity.set(`logical|${logicalId}`, row.action as LedgerAction);
    }
  }

  for (const row of rows) {
    const logicalId = row.originalMessageId ?? row.sourceId;
    if (overrideByLogicalId.has(logicalId)) {
      decisions.set(row.sourceId, overrideByLogicalId.get(logicalId) ?? null);
      continue;
    }
    const direct = byIdentity.get(`${row.sourceTable}|${row.sourceId}`);
    const fallback = byIdentity.get(`logical|${logicalId}`);
    // A direct row beats the logical fallback, but never erase an existing
    // verdict: a malformed duplicate must not turn a decided signal into null.
    const resolved = direct !== undefined ? direct : fallback;
    if (resolved !== undefined || !decisions.has(row.sourceId)) {
      decisions.set(row.sourceId, resolved === undefined ? null : resolved);
    }
  }

  return decisions;
}

/**
 * 遍历频道消息，产出「可用」的成交腿（只保留分类账判定为买卖的行）。
 * Source rows come from both the live Message table and the MessageHistory
 * archive; the live row wins when the same logical message exists in both.
 *
 * Rows without an ingestedAt anchor still emit legs, flagged as no-anchor so
 * they are visible instead of silently dropped.
 */
export async function collectTradeLegs(
  params: {
    start: Date;
    end: Date;
    channelIds?: string[];
  },
  deps: PaperTradeLegDependencies = {},
): Promise<PaperTradeLeg[]> {
  const loadActiveChannelIds = deps.loadActiveChannelIds ?? defaultLoadActiveChannelIds;
  const loadMessages = deps.loadMessages ?? defaultLoadMessages;
  const resolveDecisions = deps.resolveDecisions ?? resolveLedgerDecisions;

  const activeChannelIds = await loadActiveChannelIds(params.channelIds);
  if (activeChannelIds.length === 0) return [];

  const rows = await loadMessages({
    start: params.start,
    end: params.end,
    channelIds: activeChannelIds,
    ...(deps.onLoadStats ? { onLoadStats: deps.onLoadStats } : {}),
  });
  const activeSet = new Set(activeChannelIds);
  const filtered = rows.filter((row) => activeSet.has(row.channelId));
  if (filtered.length === 0) return [];

  const anchored = filtered.filter((row) => row.signalAt != null);
  const anchorless = filtered.filter((row) => row.signalAt == null);

  const decisions = await resolveDecisions({ rows: filtered, ruleVersion: PARSER_VERSION });

  const ordered = anchored.slice().sort((a, b) => {
    if (a.channelId !== b.channelId) return a.channelId.localeCompare(b.channelId);
    const at = a.signalAt!.getTime() - b.signalAt!.getTime();
    if (at !== 0) return at;
    if (a.sourceTable !== b.sourceTable) return a.sourceTable === "Message" ? -1 : 1;
    return a.sourceId.localeCompare(b.sourceId);
  });

  const legs: PaperTradeLeg[] = [];
  const emitted = new Set<string>();
  // Logical identity of each source message already replayed. A live row and
  // its archive copy share originalMessageId, so this collapses them without
  // collapsing two genuinely separate posts that happen to read alike.
  // Content fingerprinting was wrong here: a KOL re-posts identical wording
  // on different days and those are two real trades, not a duplicate ingest.
  const seenLogical = new Set<string>();

  const pushLegs = (row: PaperSourceMessage, action: TradingAction, at: Date | null) => {
    const content = [row.content, ...row.ocrTexts].filter(Boolean).join("\n");
    if (!content.trim()) return;
    for (const intent of sliceIntents(content)) {
      const key = `${row.sourceTable}|${row.sourceId}|${intent.code}|${action}`;
      if (emitted.has(key)) continue;
      emitted.add(key);
      legs.push({
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        messageId: row.messageId,
        originalMessageId: row.originalMessageId,
        channelId: row.channelId,
        signalAt: at,
        action,
        code: intent.code,
        name: intent.name,
        parserVersion: PARSER_VERSION,
        anchorMissing: at == null,
      });
    }
  };

  for (const row of ordered) {
    const action = decisions.get(row.sourceId) ?? null;
    if (action !== "buy" && action !== "sell") continue;

    const content = [row.content, ...row.ocrTexts].filter(Boolean).join("\n");
    if (!content.trim()) continue;

    const logicalId = `${row.channelId}|${row.originalMessageId ?? row.sourceId}`;
    if (seenLogical.has(logicalId)) continue;
    seenLogical.add(logicalId);

    pushLegs(row, action, row.signalAt);
  }

  for (const row of anchorless) {
    const action = decisions.get(row.sourceId) ?? null;
    if (action !== "buy" && action !== "sell") continue;

    const content = [row.content, ...row.ocrTexts].filter(Boolean).join("\n");
    if (!content.trim()) continue;
    const logicalId = `${row.channelId}|${row.originalMessageId ?? row.sourceId}`;
    if (seenLogical.has(logicalId)) continue;
    seenLogical.add(logicalId);

    pushLegs(row, action, null);
  }

  return legs;
}
