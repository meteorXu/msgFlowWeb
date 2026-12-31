import { prisma } from "@/lib/db";
import { SIGNAL_TRADING_CHANNEL_WHERE } from "@/lib/signal-classification-scope";
import {
  findAmbiguousStockMentions,
  findStockMentionsInText,
  findStocksInText,
  stockCandidatesByPrefix,
} from "@/lib/stock-names";
import { extractSuccessfulOcrFromJson, normalizeHtmlWhitespace } from "@/lib/text-normalize";
import { buildPaperSignalText } from "@/lib/paper-signal-text";
import { buildOverrideSourceFingerprint } from "@/lib/override-source-fingerprint";
import {
  SIGNAL_RULE_VERSION,
  findTradeActionHits,
  isForeignSignalSpeaker,
  isConditionalTradeClause,
  isQuestionClauseAt,
  prepareSignalText,
  type TradeActionHit,
  type TradingAction,
  parseConditionalSellLimit,
  isAtOpenSellAfter,
  stockClauseRangeAt,
  matchEmptyBookClose,
} from "@/lib/trading-signal";
import {
  isOverrideKind,
  parseStoredOverrideTargets,
  resolveFinalSignalAction,
  type OverrideKind,
} from "@/lib/signal-overrides";
import {
  decidePaperEligibility,
  type PaperDigestVerdict,
  type PaperEligibility,
} from "@/lib/paper-eligibility";
import {
  paperCandidateSubject,
  recordPaperSignalCandidates,
  type PaperCandidateAnalysisLike,
} from "@/lib/paper-signal-candidates";
import {
  loadPaperDigestLayers,
  resolvePaperDigestCoverage,
} from "@/lib/paper-digest-eligibility";
import { beijingDateLabel } from "@/lib/session-window";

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
  /** The code is held, but shares bought today are not T+1 sellable yet. */
  | "rejected_t_plus_one"
  /** No observable trustworthy one-minute bar exists at or before the signal. */
  | "rejected_unverifiable_market"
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
  /** Provider provenance copied from the quote fetcher. */
  quoteSource?: "hithink" | "eastmoney" | "tencent" | "sina";
  /** Actual interval supplied by the provider. Paper execution requires 1. */
  barIntervalMinutes?: number;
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
 * 涨停跌停是价格，不是墙（2026-12-16）。
 *
 * 原来这里判断 K 线是不是被封死：整根都贴在涨停价上就买不进，整根贴在
 * 跌停价上就卖不掉，量价没测全的 K 线落在涨跌停价上算「不可验证」。
 *
 * 现在不再挡单。模拟盘要回答的是「这个 KOL 做了什么决定」，不是市场
 * 微观结构：他把话说出来了，就算封板也得成交，而且 A 股的 T+1 规则仍然
 * 留着 —— 那是市场的规则，不是微观结构。
 *
 * 保留了这两个函数：历史订单里还有这些状态，报表要能读它们。
 */
export function isLimitLocked(
  bar: MinuteBar,
  prevClose: number,
  ratio: number,
  side: OrderSide,
): boolean {
  if (!bar.ohlcComplete) return false;
  if (!Number.isFinite(prevClose) || prevClose <= 0) return false;
  const limitUp = Math.round(prevClose * (1 + ratio) * 100) / 100;
  const limitDown = Math.round(prevClose * (1 - ratio) * 100) / 100;
  if (side === "buy") return bar.low >= limitUp - 0.001;
  return bar.high <= limitDown + 0.001;
}

/** Legacy diagnostic helper. Paper execution uses pickLatestBarAtOrBefore. */
export function pickNextBar(bars: MinuteBar[], afterLabel: string): MinuteBar | null {
  for (const bar of bars) {
    if (bar.time > afterLabel) return bar;
  }
  return null;
}

/**
 * The latest minute bar whose starting minute is not later than the signal.
 *
 * Minute-bar opening prices are observable at the start of the bar, so a bar
 * labelled with the signal's own minute can be used without looking ahead.
 * This is the replacement for the old "next bar after the signal" rule.
 */
export function pickLatestBarAtOrBefore(
  bars: MinuteBar[],
  atLabel: string,
): MinuteBar | null {
  let selected: MinuteBar | null = null;
  for (const bar of bars) {
    if (bar.time > atLabel) continue;
    if (selected == null || bar.time > selected.time) selected = bar;
  }
  return selected;
}

/**
 * 生成一笔成交计划。纯函数，不碰数据库，方便单测。
 *
 * 注意 qty 的推导顺序：先按名义金额算股数并取整手，再用可用现金约束
 * （名义金额固定 10 万，超出可用现金时按整手递减直到付得起佣金）。
 */
export function planFill(params: {
  side: OrderSide;
  bar: MinuteBar | null;
  prevClose: number;
  code: string;
  name: string;
  availableShares: number;
  /** Total position size, including shares bought on the sell's trading day. */
  existingPositionShares?: number;
  totalValue: number;
  /** Uncommitted cash; a buy may never drive the account negative. */
  availableCash?: number;
  openPriceFallback?: number | null;
  /** Observable execution price. Defaults to bar.open for legacy callers. */
  executionPrice?: number | null;
  /**
   * Quantity proportion from the text. On a sell it is the fraction of held
   * shares to sell (减半/减1/3/清仓/全卖); on a buy it is the fraction of the
   * currently held shares to add back (接回三分之一 = 1/3). Absent means the
   * ordinary full sell or fixed-notional buy.
   */
  quantityRatio?: number | null;
  /** Buy position size as a fraction of account totalValue (一成=0.1, 满仓=1). */
  targetNotionalRatio?: number | null;
}): FillPlan {
  const {
    side,
    bar,
    availableShares,
    totalValue,
    availableCash = Number.POSITIVE_INFINITY,
  } = params;
  const executionPrice = params.executionPrice ?? bar?.open;

  if (!bar || executionPrice == null || !Number.isFinite(executionPrice) || executionPrice <= 0) {
    return { side, qty: 0, fillPrice: 0, fee: 0, status: "rejected_no_quote" };
  }
  if (bar.volume <= 0) {
    return { side, qty: 0, fillPrice: 0, fee: 0, status: "rejected_suspended" };
  }

  if (side === "sell") {
    const existingPositionShares = params.existingPositionShares ?? availableShares;
    if (existingPositionShares <= 0) {
      return { side, qty: 0, fillPrice: executionPrice, fee: 0, status: "rejected_no_position" };
    }
    if (availableShares <= 0) {
      return { side, qty: 0, fillPrice: executionPrice, fee: 0, status: "rejected_t_plus_one" };
    }
    // A proportional sell (减半/减1/3/清仓/全卖) fills only that fraction of
    // the held shares; absent a ratio it is the ordinary full-quantity sell.
    const ratio =
      params.quantityRatio != null
        ? Math.min(1, Math.max(0, params.quantityRatio))
        : 1;
    const qty = roundLotShares("sell", Math.floor(availableShares * ratio));
    if (qty <= 0) {
      return { side, qty: 0, fillPrice: executionPrice, fee: 0, status: "rejected_lot" };
    }
    const notional = qty * executionPrice;
    return { side, qty, fillPrice: executionPrice, fee: computeFee("sell", notional), status: "filled" };
  }

  // 风险上限已移除（#75）：单笔名义金额即上限，不再按总资产比例封顶。
  // A proportional add-back (e.g. 接回三分之一) sizes the buy from the
  // currently held shares, not from account totalValue. A position-size
  // directive (一成/两成/三成/五成/七成/满仓) still uses totalValue instead.
  const targetNotional =
    params.quantityRatio == null && params.targetNotionalRatio != null
      ? totalValue * Math.min(1, Math.max(0, params.targetNotionalRatio))
      : ORDER_NOTIONAL;
  const positionShares =
    params.existingPositionShares ?? params.availableShares ?? 0;
  const targetShares =
    params.quantityRatio != null
      ? roundLotShares(
          "buy",
          Math.floor(positionShares * Math.min(1, Math.max(0, params.quantityRatio))),
        )
      : roundLotShares("buy", targetNotional / executionPrice);
  let qty = targetShares;

  if (qty <= 0) {
    return { side, qty: 0, fillPrice: executionPrice, fee: 0, status: "rejected_lot" };
  }

  // Commission is charged on top of notional. Reduce by board lots until the
  // whole debit fits, otherwise a nominal 100k order can overdraw a nearly
  // exhausted account by a few yuan.
  while (qty > 0) {
    const notional = qty * executionPrice;
    const fee = computeFee("buy", notional);
    if (notional + fee <= availableCash + 0.005) {
      return { side, qty, fillPrice: executionPrice, fee, status: "filled" };
    }
    qty -= 100;
  }
  return { side, qty: 0, fillPrice: executionPrice, fee: 0, status: "rejected_insufficient_cash" };
}

export interface PaperStockIntent {
  code: string;
  name: string;
}

export interface PaperIntentAnalysis {
  /** Ordinary stocks that can be sent to the simulation. */
  executable: PaperStockIntent[];
  /** Identified ETFs. They are intentionally outside the first release. */
  etfs: PaperStockIntent[];
}

export interface PaperActionIntent extends PaperStockIntent {
  action: "buy" | "sell";
  /**
   * Conditional limit order (#79): a sell that fills only when the day high
   * reaches prevClose * (1 + limitPercentAbovePrevClose/100), at that limit
   * price, and lapses otherwise. Null means an ordinary market order.
   */
  limitPercentAbovePrevClose?: number | null;
  /**
   * Open-market sell (#80): "汇顶科技我开盘就卖了" fills at the open price
   * (the call-auction result), not at the signal-minute bar and not at a
   * limit. Null/absent means the ordinary signal-minute execution.
   */
  atOpen?: boolean;
  /**
   * Quantity proportion parsed from the text. On a sell: 减半/减一半/减1/2/
   * 减二分之一 -> 0.5, 减1/3/减三分之一 -> 1/3, 减2/3/减三分之二 -> 2/3,
   * 清仓/全卖/全部卖出/清空 -> 1. On a buy: 接回三分之一/接回一半 -> that
   * fraction of the currently held shares. Absent means the ordinary full sell
   * or fixed-notional buy.
   */
  quantityRatio?: number | null;
  /**
   * Buy position size as a fraction of account totalValue: 一成=0.1, 两成=0.2,
   * 三成=0.3, 五成=0.5, 七成=0.7, 满仓=1. Absent means the fixed nominal order.
   */
  targetNotionalRatio?: number | null;
}

export type PaperIntentIssueReason =
  | "rejected_no_action"
  | "rejected_conditional"
  | "rejected_ambiguous_action";

export interface PaperIntentIssue extends PaperStockIntent {
  reason: PaperIntentIssueReason;
  action: TradingAction;
}

export interface PaperActionAnalysis {
  executable: PaperActionIntent[];
  issues: PaperIntentIssue[];
  etfs: PaperStockIntent[];
  /**
   * Short-name mentions that match several listed stocks. They stay out of the
   * executable legs, but the execution layer may bind them to a uniquely-held
   * position at the signal instant. Persisting the hint keeps that decision
   * auditable instead of silently dropping the message.
   */
  ambiguousTargets?: Array<{
    hintText: string;
    action: "buy" | "sell";
    quantityRatio?: number | null;
  }>;
  /**
   * Target-less trade directives that must be audited and must never inherit a
   * previous target (for example "分批买入了" after a stock-specific message).
   */
  blockedTargetless?: {
    reason: PaperIntentIssueReason;
    action: TradingAction;
  };
}

function findEtfCodesInText(content: string): PaperStockIntent[] {
  const out: PaperStockIntent[] = [];
  const seen = new Set<string>();
  for (const match of content.matchAll(/(?:^|[^0-9])([0-9]{6})(?=[^0-9]|$)/g)) {
    const code = match[1]!;
    if (!isEtfCode(code) || seen.has(code)) continue;
    seen.add(code);
    // The shared stock dictionary intentionally excludes ETFs, so the code is
    // the only reliable identity here. The rejection audit needs the code; a
    // display name is not required for a message that never reaches trading.
    out.push({ code, name: `ETF ${code}` });
  }
  return out;
}

/**
 * Preserve every outcome of target extraction instead of dropping unsupported
 * matches. The caller can then write an auditable rejection for ETF-only and
 * target-less messages rather than making them disappear.
 */
export function analyzePaperIntents(
  content: string,
  channelName?: string | null,
  kolNickname?: string | null,
  action?: TradingAction | null,
): PaperIntentAnalysis {
  if (isForeignSignalSpeaker(content, channelName, kolNickname)) {
    return { executable: [], etfs: [] };
  }

  const normalized = normalizeHtmlWhitespace(content ?? "");
  // The durable classification ledger owns the message-level genre gate.
  // Re-running the classifier here would repeat the most expensive part of the
  // pipeline for every target-bearing message.
  if (action === "research") {
    return { executable: [], etfs: [] };
  }

  // Scan only the KOL's own current message. Headers, reply quotes and QA
  // blocks can contain other speakers' stocks; treating them as this KOL's
  // target is what made the nickname "全英格尔" become "格尔软件".
  const text = prepareSignalText(normalized, channelName, kolNickname);
  const executable: PaperStockIntent[] = [];
  const etfs: PaperStockIntent[] = [];
  const seen = new Set<string>();
  for (const hit of findStocksInText(text)) {
    if (seen.has(hit.code)) continue;
    seen.add(hit.code);
    const intent = { code: hit.code, name: hit.name };
    if (isEtfCode(hit.code)) etfs.push(intent);
    else executable.push(intent);
  }
  for (const etf of findEtfCodesInText(text)) {
    if (seen.has(etf.code)) continue;
    seen.add(etf.code);
    etfs.push(etf);
  }
  return { executable, etfs };
}

/** 把一条消息切成 N 个可执行的普通股票交易意图。 */
export function sliceIntents(
  content: string,
  channelName?: string | null,
  kolNickname?: string | null,
  action?: TradingAction | null,
): PaperStockIntent[] {
  return analyzePaperIntents(content, channelName, kolNickname, action).executable;
}

/**
 * Bind each target to the buy/sell action in its own clause. The message-level
 * classification is only a hard gate; it must never be copied onto every stock
 * in a multi-clause post.
 */

/** Sell-proportion phrases and their ratio. Longest/more specific first. */
const SELL_RATIO_TERMS: ReadonlyArray<readonly [string, number]> = [
  ["对子顶起码减半", 0.5],
  ["起码减半", 0.5],
  ["卖一些", 1 / 3],
  ["减三分之一", 1 / 3],
  ["减1/3", 1 / 3],
  ["减1/2", 0.5],
  ["减二分之一", 0.5],
  ["减一半", 0.5],
  ["减半", 0.5],
  ["减三分之二", 2 / 3],
  ["减2/3", 2 / 3],
  ["清仓", 1],
  ["清空", 1],
  ["全卖", 1],
  ["全部卖出", 1],
  ["全部卖", 1],
  ["板卖完", 1],
  ["全部卖完", 1],
  ["卖完", 1],
  ["全止盈", 1],
  ["全部止盈", 1],
  ["止盈", 1],
];

/**
 * The sell proportion named near a stock mention. Only an explicit ratio
 * changes the quantity; a bare 卖出/减仓 keeps the ordinary full-quantity
 * behavior, so existing fills are unchanged unless the text asks for a
 * fraction or a full liquidation.
 */
const BUY_RATIO_TERMS: ReadonlyArray<readonly [string, number]> = [
  ["接回三分之一", 1 / 3],
  ["接回1/3", 1 / 3],
  ["接回一半", 0.5],
  ["接回半仓", 0.5],
  ["接回二分之一", 0.5],
  ["接回2/3", 2 / 3],
  ["接回三分之二", 2 / 3],
  ["满仓", 1],
  ["七成", 0.7],
  ["五成", 0.5],
  ["半仓", 0.5],
  ["三成", 0.3],
  ["两成", 0.2],
  ["二成", 0.2],
  ["一成", 0.1],
];

/** The buy position size named near a stock mention (X成/满仓). */
function buyRatioAt(
  text: string,
  start: number,
  end: number,
  bounds?: readonly [number, number],
): number | null {
  // The caller already supplies the exact clause when there is no bracket
  // section. Never widen that clause by 30 characters: doing so lets a ratio
  // from the previous stock leak across a comma into the next stock.
  const lo = bounds ? Math.max(0, bounds[0]) : Math.max(0, start);
  const hi = bounds ? Math.min(text.length, bounds[1]) : Math.min(text.length, end);
  const clause = text.slice(lo, hi);
  for (const [term, ratio] of BUY_RATIO_TERMS) {
    if (clause.includes(term)) return ratio;
  }
  // Add-back wording can put the target between the verb and the fraction:
  // "接回电科网安，大概早上卖出的三分之一". It must stay tied to a buy verb.
  const addBackScope = bounds
    ? clause
    : text.slice(Math.max(0, start - 8), Math.min(text.length, end + 24));
  const addBack = addBackScope.match(
    /(?:接回|回补|补回|低吸)[^。；;\n\r]{0,40}(三分之一|二分之一|三分之二|一半|1\/3|1\/2|2\/3)/,
  );
  if (addBack) {
    if (addBack[1] === "三分之一" || addBack[1] === "1/3") return 1 / 3;
    if (addBack[1] === "二分之一" || addBack[1] === "一半" || addBack[1] === "1/2") return 0.5;
    if (addBack[1] === "三分之二" || addBack[1] === "2/3") return 2 / 3;
  }
  return null;
}

function isHeldShareBuyRatio(text: string, start: number, end: number): boolean {
  // The add-back verb and its fraction may sit on opposite sides of a comma.
  // Keep the window local to this phrase so another stock cannot borrow it.
  const lo = Math.max(0, start - 8);
  const hi = Math.min(text.length, end + 24);
  const clause = text.slice(lo, hi);
  return /(?:接回|回补|补回|低吸|买回)[^。；;\n\r]{0,40}(?:三分之一|二分之一|三分之二|一半|1\/3|1\/2|2\/3)/.test(
    clause,
  );
}

function sellRatioAt(
  text: string,
  start: number,
  end: number,
  bounds?: readonly [number, number],
): number | null {
  // The caller already supplies the exact clause when there is no bracket
  // section. Never widen that clause by 30 characters: doing so lets a ratio
  // from the previous stock leak across a comma into the next stock.
  const lo = bounds ? Math.max(0, bounds[0]) : Math.max(0, start);
  const hi = bounds ? Math.min(text.length, bounds[1]) : Math.min(text.length, end);
  const clause = text.slice(lo, hi);
  for (const [term, ratio] of SELL_RATIO_TERMS) {
    if (clause.includes(term)) return ratio;
  }
  // A bare “分批减/分批卖” is an explicit partial sell in the paper desk. It
  // must not silently become a full liquidation; explicit full-close phrases
  // above (清仓/清空/卖完) still win with ratio 1.
  if (clause.includes("分批") && /(?:减仓|减|卖|止盈|取关)/.test(clause)) {
    return 0.5;
  }
  return null;
}

const ADJACENT_SELL_RATIO_START_RE =
  /^(?:减仓?\s*)?(?:减半|减一半|减三分之一|减1\/3|减1\/2|减二分之一|减三分之二|减2\/3|清仓|清空|全卖|全部卖|全部卖出|卖完|止盈)/;

/**
 * A sell instruction may put its proportion in the immediately adjacent
 * comma-separated segment: 绿盟减仓，减半. The look-ahead is deliberately one
 * segment only and requires the next segment to open with a ratio phrase, so a
 * later stock or a second comma cannot leak a fraction into this target.
 */
function sellRatioAtWithAdjacent(
  text: string,
  start: number,
  end: number,
  bounds?: readonly [number, number],
): number | null {
  const direct = sellRatioAt(text, start, end, bounds);
  if (direct != null) return direct;
  if (bounds) return null;
  const comma = text[end];
  if (comma !== "，" && comma !== ",") return null;
  let nextStart = end + 1;
  while (nextStart < text.length && /[ \t\u3000]/.test(text[nextStart] ?? "")) {
    nextStart += 1;
  }
  let nextEnd = nextStart;
  while (nextEnd < text.length && !/[，,。；;！!？?\n\r]/.test(text[nextEnd] ?? "")) {
    nextEnd += 1;
  }
  if (nextStart >= nextEnd) return null;
  const next = text.slice(nextStart, nextEnd).trim();
  if (!ADJACENT_SELL_RATIO_START_RE.test(next)) return null;
  return sellRatioAt(next, 0, next.length);
}

const PAPER_MULTI_ACCOUNT_RE =
  /(?:这个|该|另一个|其他|别的)?(?:账号|账户|帐号|帐户|小号)/;

/**
 * Paper-only trade verbs. Shared classification stays untouched; these are
 * verbs that proved unambiguous in the paper-trading audit corpus.
 */
function findPaperOnlyActionHits(text: string): TradeActionHit[] {
  const terms: ReadonlyArray<
    readonly [string, "buy" | "sell", readonly string[] | undefined]
  > = [
    ["卖掉了", "sell", undefined],
    ["卖完", "sell", undefined],
    ["走完", "sell", undefined],
    ["不留", "sell", undefined],
    ["先撤", "sell", undefined],
    ["撤了", "sell", undefined],
    ["撤", "sell", ["撤单", "撤销"]],
    ["加了", "buy", undefined],
    ["进了", "buy", undefined],
    ["切了", "buy", undefined],
    ["进", "buy", ["进来", "进步"]],
    ["加", "buy", ["加速", "增加", "加的", "加过"]],
  ];
  const hits: TradeActionHit[] = [];
  for (const [term, action, excluded] of terms) {
    let from = 0;
    while (from < text.length) {
      const at = text.indexOf(term, from);
      if (at < 0) break;
      const end = at + term.length;
      const window = text.slice(at, Math.min(text.length, at + 6));
      const excludedByComposite = excluded?.some((word) => window.startsWith(word));
      const duplicate = hits.some(
        (hit) => hit.action === action && hit.start <= at && hit.end >= end,
      );
      if (!excludedByComposite && !duplicate) {
        hits.push({ start: at, end, action, term });
      }
      from = end;
    }
  }
  return hits;
}

/** Paper-specific action hits: shared verbs plus the bounded audit vocabulary. */
function findPaperActionHits(
  text: string,
  ctx: { channelName?: string | null; kolNickname?: string | null },
): TradeActionHit[] {
  const combined = [
    ...findTradeActionHits(text, ctx),
    ...findPaperOnlyActionHits(text),
  ].sort((a, b) => a.start - b.start || a.end - b.end);
  const deduped: TradeActionHit[] = [];
  for (const hit of combined) {
    const overlapIndex = deduped.findIndex(
      (kept) => kept.action === hit.action && hit.start < kept.end && kept.start < hit.end,
    );
    if (overlapIndex < 0) {
      deduped.push(hit);
      continue;
    }
    const kept = deduped[overlapIndex]!;
    if (hit.end - hit.start > kept.end - kept.start) {
      deduped[overlapIndex] = hit;
    }
  }
  return deduped.sort((a, b) => a.start - b.start || a.end - b.end);
}

interface BracketSection {
  start: number;
  end: number;
  label: string;
}

/**
 * Paper-only section boundaries for structured posts such as
 * "【持仓】思特奇、二六三 【今日止盈】西安饮食20%-止盈".
 *
 * The shared classifier deliberately works without these sections. The paper
 * desk, however, must not copy the 止盈 label onto every stock in a holdings
 * list. A section ends at the next bracket header or at a sentence/paired-space
 * boundary, whichever comes first.
 */
function bracketSectionsAt(text: string): BracketSection[] {
  const sections: BracketSection[] = [];
  const headerRe = /【([^】\r\n]{1,20})】/g;
  const headers = [...text.matchAll(headerRe)].map((match) => ({
    start: match.index ?? 0,
    contentStart: (match.index ?? 0) + match[0].length,
    label: match[1] ?? "",
    end: (match.index ?? 0) + match[0].length,
  }));
  for (let i = 0; i < headers.length; i += 1) {
    const header = headers[i]!;
    const nextHeader = headers[i + 1]?.start ?? text.length;
    const tail = text.slice(header.contentStart, nextHeader);
    const stopMatch = tail.match(/[。；;\n\r]|\s{2,}/);
    const end = header.contentStart + (stopMatch?.index ?? tail.length);
    sections.push({ start: header.start, end, label: header.label });
  }
  return sections;
}

function sectionAt(sections: readonly BracketSection[], index: number): BracketSection | null {
  return sections.find((section) => index >= section.start && index < section.end) ?? null;
}

/**
 * Conditional sections that are common in KOL prose but are not in the shared
 * global marker list. Keep this local to paper trading: promoting 冲高 into
 * the global classifier would change classification counts and force a
 * derived-data backfill.
 */
function isPaperConditionalClause(text: string, start: number, end: number): boolean {
  if (isConditionalTradeClause(text, start, end)) return true;
  const clause = text.slice(Math.max(0, start), Math.min(text.length, end));
  if (/如果|假如|要是|万一|倘若|除非|的话/.test(clause)) return true;
  // Future/hedging words are conditional only when they are tied to the
  // action. A clause such as “尾盘减掉刚跌停加的” contains no future marker,
  // while “明天低吸” or “等回调再买” must stay out of execution.
  if (
    /(?:明天|明日|下周|下周[一二三四五六日天]?|到时候|等(?:回调|跌|修复|回踩)|等着|应该(?:还)?会|可能会)[^，,。；;\n\r]{0,16}(?:买|卖|减|加|清|取关|低吸|止盈|止损)/.test(
      clause,
    )
  ) {
    return true;
  }
  if (
    /(?:计划|打算|准备)[^，,。；;\n\r]{0,16}(?:买|卖|减|加|清|取关|低吸|止盈|止损)/.test(
      clause,
    )
  ) {
    return true;
  }
  if (
    /(?:站稳|突破|跌破|回踩|站上|冲高|拉高|反弹)[^。；;\n\r]{0,16}(?:就|才)[^。；;\n\r]{0,12}(?:卖|减|清|取关|止盈|止损)/.test(
      clause,
    )
  ) {
    return true;
  }
  return false;
}

/**
 * A retrospective sentence ("二六三减仓后利润垫在30%") explains what already
 * happened; it is not a fresh sell instruction when it sits outside a trade
 * section. Do not filter "我减仓了" (past tense with 了, which is a live trade).
 */
function isRetrospectiveAction(text: string, hitEnd: number): boolean {
  const tail = text.slice(hitEnd, hitEnd + 4);
  return /^(?:后|之后|以后|完了)/.test(tail);
}

/**
 * A "分批" instruction without a precise fraction is not an executable full
 * liquidation. 分批清仓 is the one bare form that still explicitly means all.
 */
function isBatchWithoutFraction(text: string, start: number, end: number): boolean {
  const clause = text.slice(Math.max(0, start), Math.min(text.length, end));
  if (!clause.includes("分批")) return false;
  if (/(?:分批|分批式)?(?:清仓|清空|全部卖出|全部卖完|卖完|全卖)/.test(clause)) return false;
  // A bare sell-side 分批 is handled as a half sell by sellRatioAt. Only
  // buy-side 分批 without a size remains ambiguous.
  return /(?:分批买入|分批买|分批加仓|分批加)/.test(clause);
}


/** Advice/hedging wording is not a confirmed execution. */
const PAPER_SUGGESTION_REGISTER_RE =
  /(?:建议|可以考虑|考虑|可考虑|适当|适度|酌情|稳妥(?:的)?可以|小拉小减|大拉大减)/;

/** Actions that cannot be executed yet, even when they contain sell wording. */
const PAPER_FUTURE_ACTION_RE =
  /(?:等(?:一下|会|着|待|到)|回落|反弹|回踩|第二天|明天|明日|下周|等尾盘|盘后再|到时候|计划|打算|准备|计划再|如果|假如|要是|万一|除非|冲高|拉高|站稳|突破|跌破)[^。；;\n\r]{0,20}(?:买|卖|减|加|清|取关|低吸|止盈|止损|再接|再加)/u;

export interface AmbiguousTargetOccurrence {
  start: number;
  end: number;
  hintText: string;
  candidates: Array<{ code: string; name: string }>;
  action: "buy" | "sell";
  quantityRatio?: number | null;
  atOpen?: boolean;
  limitPercentAbovePrevClose?: number | null;
  targetNotionalRatio?: number | null;
}

/**
 * Evaluate every ambiguous short-name occurrence with the same clause,
 * condition, suggestion and proportion rules the executable path uses.
 * The admin UI reads this to offer candidate choices; the replay uses the
 * offsets to verify a stored selection still points at the same token.
 */
export function analyzeAmbiguousTargetOccurrences(
  content: string,
  channelName: string | null | undefined,
  kolNickname: string | null | undefined,
  ledgerAction: LedgerAction,
): AmbiguousTargetOccurrence[] {
  if (ledgerAction !== "buy" && ledgerAction !== "sell") return [];
  if (isForeignSignalSpeaker(content, channelName, kolNickname)) return [];
  const { paperText } = buildPaperSignalText(content ?? "", channelName, kolNickname);
  if (!paperText.trim()) return [];
  const mentions = findAmbiguousStockMentions(paperText);
  if (mentions.length === 0) return [];
  const allActions = findPaperActionHits(paperText, { channelName, kolNickname });
  const actions = allActions.filter((hit) => !isRetrospectiveAction(paperText, hit.end));
  const out: AmbiguousTargetOccurrence[] = [];
  for (const mention of mentions) {
    if (isQuestionClauseAt(paperText, mention.start)) continue;
    const [clauseStart, clauseEnd] = stockClauseRangeAt(paperText, mention.start);
    if (PAPER_FUTURE_ACTION_RE.test(paperText.slice(clauseStart, clauseEnd))) continue;
    if (isPaperConditionalClause(paperText, clauseStart, clauseEnd)) continue;
    const clause = paperText.slice(clauseStart, clauseEnd);
    const clauseActions = actions.filter(
      (hit) => hit.start >= clauseStart && hit.end <= clauseEnd,
    );
    const uniqueActions = [...new Set(clauseActions.map((hit) => hit.action))];
    let action: "buy" | "sell" | null = null;
    if (uniqueActions.length === 1 && (uniqueActions[0] === "buy" || uniqueActions[0] === "sell")) {
      action = uniqueActions[0];
    } else if (uniqueActions.length === 0) {
      // A verb the paper-only table does not carry can still be the ledger's
      // own direction. Keep the ledger verdict only when the clause shows a
      // matching verb, so a bare mention never becomes a trade.
      if (ledgerAction === "sell" && /(?:卖|减|清|走|撤|止盈|止损|取关)/.test(clause)) {
        action = "sell";
      } else if (ledgerAction === "buy" && /(?:买|加|进|补|接回|低吸)/.test(clause)) {
        action = "buy";
      }
    }
    if (!action || action !== ledgerAction) continue;
    // Advice after the mention is not an executed instruction.
    if (PAPER_SUGGESTION_REGISTER_RE.test(paperText.slice(mention.end, clauseEnd))) continue;
    if (isBatchWithoutFraction(paperText, clauseStart, clauseEnd)) continue;
    const occurrence: AmbiguousTargetOccurrence = {
      start: mention.start,
      end: mention.end,
      hintText: mention.hintText,
      candidates: mention.candidates,
      action,
    };
    if (action === "sell") {
      const limit = parseConditionalSellLimit(clause)?.percentAbovePrevClose ?? null;
      if (limit != null) occurrence.limitPercentAbovePrevClose = limit;
      else if (isAtOpenSellAfter(clause, mention.start - clauseStart)) occurrence.atOpen = true;
      const ratio = sellRatioAtWithAdjacent(paperText, clauseStart, clauseEnd);
      if (ratio != null) occurrence.quantityRatio = ratio;
    } else {
      const buyRatio = buyRatioAt(paperText, clauseStart, clauseEnd);
      if (buyRatio != null) {
        if (isHeldShareBuyRatio(paperText, clauseStart, clauseEnd)) occurrence.quantityRatio = buyRatio;
        else occurrence.targetNotionalRatio = buyRatio;
      }
    }
    out.push(occurrence);
  }
  return out;
}

export function analyzePaperActionIntents(
  content: string,
  channelName: string | null | undefined,
  kolNickname: string | null | undefined,
  ledgerAction: LedgerAction,
): PaperActionAnalysis {
  // The paper desk consumes confirmed trades only. Research, plans, reviews,
  // watch/position notes and experience must not create rejection rows for
  // every stock mentioned in their body.
  if (ledgerAction !== "buy" && ledgerAction !== "sell") {
    return { executable: [], issues: [], etfs: [] };
  }
  if (isForeignSignalSpeaker(content, channelName, kolNickname)) {
    return { executable: [], issues: [], etfs: [] };
  }

  const signalText = buildPaperSignalText(content ?? "", channelName, kolNickname);
  const { normalized, text, paperText } = signalText;
  const targetAnalysis = analyzePaperIntents(normalized, channelName, kolNickname, ledgerAction);
  if (!text.trim()) return { executable: [], issues: [], etfs: targetAnalysis.etfs };

  // A structured stock-pool line `名称[代码]----时间----动作` carries both the
  // code and the action in one line, so the durable buy/sell verdict maps
  // directly to an executable intent without relying on the free-text verb
  // table (which lacks 增持/减持/移除). Parse it before the generic scan.
  const POOL_LINE_RE = /([一-龥A-Za-z0-9]{2,10})\s*\[([0-9]{6})\]\s*-{2,}[\s\S]*?-{2,}\s*(买入|增持|减持|移除)/g;
  const poolIntents: PaperActionIntent[] = [];
  const poolSeen = new Set<string>();
  if (ledgerAction === "buy" || ledgerAction === "sell") {
    for (const match of normalized.matchAll(POOL_LINE_RE)) {
      const verb = match[3];
      const action: OrderSide =
        verb === "买入" || verb === "增持" ? "buy" : "sell";
      if (action !== ledgerAction) continue;
      const code = match[2];
      if (isEtfCode(code) || poolSeen.has(code)) continue;
      poolSeen.add(code);
      poolIntents.push({ code, name: match[1], action });
    }
  }

  if (PAPER_MULTI_ACCOUNT_RE.test(paperText)) {
    return { executable: [], issues: [], etfs: targetAnalysis.etfs };
  }
  const allActions = findPaperActionHits(paperText, { channelName, kolNickname });
  // A retrospective summary ("二六三减仓后利润垫在30%") is not a fresh
  // instruction. Keep the original action scan untouched for audit/classification
  // while the paper binder ignores the action when it is explicitly in the past.
  const actions = allActions.filter((hit) => !isRetrospectiveAction(paperText, hit.end));
  const executableByAction = new Map<string, PaperActionIntent>();
  const issues: PaperIntentIssue[] = [];
  const seenIssue = new Set<string>();
  let blockedTargetless: PaperActionAnalysis["blockedTargetless"];

  if (poolIntents.length > 0) {
    return { executable: poolIntents, issues: [], etfs: targetAnalysis.etfs };
  }

  const sections = bracketSectionsAt(paperText);
  const mentionsInText = findStockMentionsInText(paperText);
  const ambiguousTargets = analyzeAmbiguousTargetOccurrences(
    content,
    channelName,
    kolNickname,
    ledgerAction,
  ).map((occurrence) => ({
    hintText: occurrence.hintText,
    action: occurrence.action,
    ...(occurrence.quantityRatio != null ? { quantityRatio: occurrence.quantityRatio } : {}),
  }));

  // A target-less "分批买入/分批卖出" must not inherit the previous message's
  // stock. It has no precise fraction and no subject, so trade nothing and
  // leave an explicit audit row instead.
  if (
    mentionsInText.length === 0 &&
    isBatchWithoutFraction(paperText, 0, paperText.length) &&
    /(?:买|卖|减|加)/.test(paperText)
  ) {
    blockedTargetless = {
      reason: "rejected_ambiguous_action",
      action: ledgerAction,
    };
  }

  const sectionBounds = (section: BracketSection | null): readonly [number, number] | undefined =>
    section ? [section.start, section.end] : undefined;

  for (const mention of mentionsInText) {
    if (isEtfCode(mention.code)) continue;
    const [baseStart, baseEnd] = stockClauseRangeAt(paperText, mention.start);
    let clauseStart = baseStart;
    let clauseEnd = baseEnd;

    // Structured KOL posts use headers such as 【持仓】 and 【今日止盈】. A
    // section label is scoped to the stocks inside that section: the 止盈 in
    // 【今日止盈】 must never become an action for the 持仓 list next to it.
    const mentionSection = sectionAt(sections, mention.start);
    if (mentionSection) {
      clauseStart = Math.max(0, mentionSection.start);
      clauseEnd = Math.min(paperText.length, mentionSection.end);
    } else {
      const nextSection = sections.find(
        (section) => section.start > mention.end && section.start < clauseEnd,
      );
      if (nextSection) clauseEnd = nextSection.start;
      const previousSection = [...sections]
        .reverse()
        .find((section) => section.end > clauseStart && section.end <= mention.start);
      if (previousSection) clauseStart = Math.max(clauseStart, previousSection.end);
    }

    let clauseActions = actions.filter(
      (hit) => hit.start >= clauseStart && hit.end <= clauseEnd,
    );

    // KOLs often put a single target on its own line and put the instruction
    // in the next paragraph:
    //
    //   二六三
    //
    //   冲高取关nn
    //
    // The ordinary clause range stops at the newline, so the target looks
    // action-less. Bind only this narrow shape: the mention must be the only
    // content on its line, and the next non-empty paragraph must start with
    // an action or a conditional trade clause. The bound condition must still
    // reach the conditional rejection below rather than becoming a trade.
    if (clauseActions.length === 0 && !mentionSection) {
      const lineStart = Math.max(
        paperText.lastIndexOf("\n", mention.start - 1) + 1,
        paperText.lastIndexOf("\r", mention.start - 1) + 1,
      );
      const nextLf = paperText.indexOf("\n", mention.end);
      const lineEnd = nextLf < 0 ? paperText.length : nextLf;
      const beforeOnLine = paperText.slice(lineStart, mention.start);
      const afterOnLine = paperText.slice(mention.end, lineEnd);
      const isExclusiveTargetLine =
        !beforeOnLine.trim() && !afterOnLine.trim();

      if (isExclusiveTargetLine) {
        let nextParagraphStart = lineEnd;
        while (
          nextParagraphStart < paperText.length &&
          /[\s\u3000]/.test(paperText[nextParagraphStart] ?? "")
        ) {
          nextParagraphStart += 1;
        }
        const nextParagraphEnd = (() => {
          for (let i = nextParagraphStart; i < paperText.length; i += 1) {
            if (/[\n\r。；;！!？?]/.test(paperText[i] ?? "")) return i;
          }
          return paperText.length;
        })();
        const nextParagraph = paperText.slice(nextParagraphStart, nextParagraphEnd);
        const nextActions = actions.filter(
          (hit) => hit.start >= nextParagraphStart && hit.end <= nextParagraphEnd,
        );
        const nextAction = nextActions[0];
        const nextStock = mentionsInText.find(
          (candidate) =>
            candidate.code !== mention.code &&
            candidate.start > mention.end &&
            candidate.start < (nextAction?.start ?? nextParagraphEnd),
        );
        const gap = nextAction
          ? paperText.slice(nextParagraphStart, nextAction.start).trim()
          : "";
        const nextHasTradeVerb = /(?:卖|减|清|取关|止盈|止损)/.test(nextParagraph);
        const nextIsConditional = isPaperConditionalClause(
          paperText,
          nextParagraphStart,
          nextParagraphEnd,
        );
        const nextIsActionParagraph =
          nextAction != null &&
          nextAction.start - nextParagraphStart <= 12 &&
          gap.length <= 8 &&
          !/[，,。；;！!？?]/.test(gap);
        const nextIsConditionalParagraph =
          nextAction == null &&
          nextHasTradeVerb &&
          nextIsConditional &&
          nextParagraphStart - mention.end <= 12;
        const bindableNextParagraph =
          (nextIsActionParagraph || nextIsConditionalParagraph) &&
          !nextStock &&
          !isQuestionClauseAt(paperText, mention.start);

        if (bindableNextParagraph) {
          clauseStart = mention.start;
          clauseEnd = nextParagraphEnd;
          clauseActions = nextActions;
        }
      }
    }

    // KOLs often put the target before a comma and put the instruction in the
    // clause that follows, but the clause splitter stops at the comma. Bind
    // only that adjacent segment, never crossing a sentence boundary, a second
    // comma, or another stock.
    if (
      clauseActions.length === 0 &&
      !mentionSection &&
      (paperText[clauseEnd] === "，" || paperText[clauseEnd] === ",")
    ) {
      let nextStart = clauseEnd + 1;
      while (
        nextStart < paperText.length &&
        /[ \t　]/.test(paperText[nextStart] ?? "")
      ) {
        nextStart += 1;
      }
      let nextEnd = nextStart;
      while (
        nextEnd < paperText.length &&
        !/[，,。；;！!？?\n\r]/.test(paperText[nextEnd] ?? "")
      ) {
        nextEnd += 1;
      }
      if (nextStart < nextEnd) {
        const nextSegment = paperText.slice(nextStart, nextEnd);
        const nextStock = mentionsInText.find(
          (candidate) =>
            candidate.code !== mention.code &&
            candidate.start >= nextStart &&
            candidate.start < nextEnd,
        );
        const nextIsQuestion = isQuestionClauseAt(paperText, nextStart);
        if (
          nextIsQuestion &&
          /(?:买|卖|减|加|清|低吸|取关|止盈|止损)/.test(nextSegment)
        ) {
          continue;
        }
        const nextActions = actions.filter(
          (hit) => hit.start >= nextStart && hit.end <= nextEnd,
        );
        const nextIsConditional = isPaperConditionalClause(paperText, nextStart, nextEnd);
        if (!nextStock && (nextActions.length > 0 || nextIsConditional)) {
          clauseStart = mention.start;
          clauseEnd = nextEnd;
          clauseActions = nextActions;
        }
      }
    }

    // Without punctuation one clause can span several targets:
    //
    //   电科数字开盘两个点我就卖了 东方通信我也开盘准备卖 然后超研股份开盘三个点我卖了
    //
    // A target that already carries its own action inside its own segment must
    // not inherit the next target's wording. Cut the clause at the next
    // target's start, so 东方通信's 准备卖 stays with 东方通信 and 电科数字 keeps
    // its own executed sell (and its own limit percent). A target without an
    // action of its own keeps the whole clause, so a co-ordinated list
    // ("盛剑 中京清了") still shares the trailing verb, and the text before the
    // first target ("如果跌破就卖 ...") still applies to every target.
    const nextMentionStart = mentionsInText.reduce(
      (earliest, candidate) =>
        candidate.start > mention.start && candidate.start < clauseEnd
          ? Math.min(earliest, candidate.start)
          : earliest,
      clauseEnd,
    );
    if (nextMentionStart < clauseEnd) {
      // The cut exists for one reason only: a future-intent word (计划/打算/准备)
      // that belongs to the next target must not drag this target's already
      // executed action into a conditional rejection. Anything else keeps the
      // existing nearest-target binding.
      const tailHasFutureIntent = /(?:计划|打算|准备)/.test(
        paperText.slice(nextMentionStart, clauseEnd),
      );
      // A verb that touches the next target ("卖了东信", "加慧博") is prefix
      // style and belongs to that next target, so it never counts as this
      // target's own action. A segment that mixes directions also keeps the
      // existing binding.
      const ownActions = actions.filter(
        (hit) => hit.start >= mention.end && hit.end < nextMentionStart,
      );
      const ownDirections = new Set(ownActions.map((hit) => hit.action));
      if (tailHasFutureIntent && ownActions.length > 0 && ownDirections.size === 1) {
        clauseEnd = nextMentionStart;
        clauseActions = actions.filter(
          (hit) => hit.start >= clauseStart && hit.end < clauseEnd,
        );
      }
    }

    // A question about a stock is not a confirmed intent. Without this guard
    // a stale/manual buy verdict creates an auditable "no action" rejection
    // for an ordinary question such as "襄阳能加点不".
    if (isQuestionClauseAt(paperText, mention.start)) {
      continue;
    }

    if (isPaperConditionalClause(paperText, clauseStart, clauseEnd)) {
      const reason = "rejected_conditional" as const;
      const issueKey = `${mention.code}|${reason}`;
      if (!seenIssue.has(issueKey)) {
        seenIssue.add(issueKey);
        issues.push({
          code: mention.code,
          name: mention.name,
          reason,
          action: clauseActions[0]?.action ?? ledgerAction,
        });
      }
      continue;
    }

    // "分批卖/分批减/分批买" without a numeric fraction is not a full
    // liquidation or a full-position buy. 分批清仓/分批卖完 remain explicit
    // full closes and fall through to the normal ratio parser.
    if (isBatchWithoutFraction(paperText, clauseStart, clauseEnd)) {
      const reason = "rejected_ambiguous_action" as const;
      const issueKey = `${mention.code}|${reason}`;
      if (!seenIssue.has(issueKey)) {
        seenIssue.add(issueKey);
        issues.push({
          code: mention.code,
          name: mention.name,
          reason,
          action: clauseActions[0]?.action ?? ledgerAction,
        });
      }
      continue;
    }


    // Suggestion and hedging language ("适当减仓", "可考虑取关", "小拉小减")
    // is advice, not a confirmed fill. Check only the part after this stock
    // mention so a column title such as "操作建议" before the stock does not
    // suppress a clear instruction that follows it.
    if (PAPER_SUGGESTION_REGISTER_RE.test(paperText.slice(mention.end, clauseEnd))) {
      clauseActions = [];
    }

    // Bind actions to their owner stock inside this clause. A single trailing
    // action after a co-ordinated list ("盛剑 中京清了") owns every target in
    // the list. Otherwise each action chooses the nearest target, with a
    // same-distance tie favoring the target that precedes the verb (the
    // normal Chinese "股票 + 动作" order).
    if (clauseActions.length > 0) {
      const clauseMentions = mentionsInText.filter(
        (candidate) =>
          candidate.start >= clauseStart && candidate.end <= clauseEnd,
      );
      const onlyAction = clauseActions[0];
      const distinctActions = new Set(clauseActions.map((hit) => hit.action));
      const ownsTargetGroup =
        distinctActions.size === 1 &&
        clauseActions.length === 1 &&
        onlyAction != null &&
        clauseMentions.length > 1 &&
        clauseMentions.every((candidate) => candidate.end <= onlyAction.start);
      if (!ownsTargetGroup) {
        const ownerFor = (hit: TradeActionHit): string | null => {
          let bestCode: string | null = null;
          let bestDistance = Number.POSITIVE_INFINITY;
          let bestBefore = false;
          for (const candidate of clauseMentions) {
            const distance =
              hit.start >= candidate.end
                ? hit.start - candidate.end
                : candidate.start >= hit.end
                  ? candidate.start - hit.end
                  : 0;
            const before = candidate.end <= hit.start;
            if (
              distance < bestDistance ||
              (distance === bestDistance && before && !bestBefore)
            ) {
              bestCode = candidate.code;
              bestDistance = distance;
              bestBefore = before;
            }
          }
          return bestCode;
        };
        clauseActions = clauseActions.filter((hit) => ownerFor(hit) === mention.code);
      }
    }
    const uniqueActions = [...new Set(clauseActions.map((hit) => hit.action))];

    if (uniqueActions.length === 1) {
      const action = uniqueActions[0];
      const key = `${mention.code}|${action}`;
      if (!executableByAction.has(key)) {
        const clause = paperText.slice(clauseStart, clauseEnd);
        const limit =
          action === "sell"
            ? parseConditionalSellLimit(clause)?.percentAbovePrevClose ?? null
            : null;
        // The at-open flag is local to this stock: test only the part of the
        // clause that follows its mention, so a later stock's 开盘 does not
        // mark this one.
        const atOpen =
          action === "sell" &&
          limit == null &&
          isAtOpenSellAfter(clause, mention.start - clauseStart);
        // A sell that names a proportion (减半/减1/3/清仓/全卖) fills only
        // that fraction of the held shares instead of all of them.
        const ratio =
          action === "sell"
            ? sellRatioAtWithAdjacent(paperText, clauseStart, clauseEnd, sectionBounds(mentionSection))
            : null;
        const buyRatio =
          action === "buy"
            ? buyRatioAt(paperText, clauseStart, clauseEnd, sectionBounds(mentionSection))
            : null;
        // A buy position-size directive (X成/满仓) uses totalValue; an add-back
        // phrase (接回三分之一) uses the currently held shares. Represent the
        // latter as quantityRatio and leave targetNotionalRatio unset.
        const targetRatio =
          action === "buy" && buyRatio != null && !isHeldShareBuyRatio(paperText, clauseStart, clauseEnd)
            ? buyRatio
            : null;
        executableByAction.set(key, {
          code: mention.code,
          name: mention.name,
          action,
          ...(limit != null ? { limitPercentAbovePrevClose: limit } : {}),
          ...(atOpen ? { atOpen: true } : {}),
          ...(ratio != null ? { quantityRatio: ratio } : {}),
          ...(buyRatio != null && targetRatio == null
            ? { quantityRatio: buyRatio }
            : {}),
          ...(targetRatio != null ? { targetNotionalRatio: targetRatio } : {}),
        });
      }
      continue;
    }

    const reason: PaperIntentIssueReason = uniqueActions.length > 1
      ? "rejected_ambiguous_action"
      : "rejected_no_action";
    const issueKey = `${mention.code}|${reason}`;
    if (seenIssue.has(issueKey)) continue;
    seenIssue.add(issueKey);
    issues.push({
      code: mention.code,
      name: mention.name,
      reason,
      action: clauseActions[0]?.action ?? ledgerAction,
    });
  }

  let executable = [...executableByAction.values()];

  // The durable ledger verdict is the authority for the message direction.
  // A mixed rebalance (for example, selling one holding to buy another)
  // legitimately carries both legs, so retain both whenever at least one
  // executable leg agrees with the ledger. A pure inverse parse (for example,
  // an added-position phrase on a sell verdict) must never create a trade;
  // reject the whole parse and leave an auditable no-action row.
  if (
    (ledgerAction === 'buy' || ledgerAction === 'sell') &&
    executable.length > 0 &&
    !executable.some((intent) => intent.action === ledgerAction)
  ) {
    const executableCodes = new Map<string, PaperIntentIssue>();
    for (const intent of executable) {
      const issue: PaperIntentIssue = {
        code: intent.code,
        name: intent.name,
        reason: "rejected_no_action",
        action: intent.action === "buy" || intent.action === "sell" ? intent.action : ledgerAction,
      };
      executableCodes.set(intent.code, issue);
    }
    for (const issue of executableCodes.values()) {
      if (seenIssue.has(`${issue.code}|${issue.reason}`)) continue;
      seenIssue.add(`${issue.code}|${issue.reason}`);
      issues.push(issue);
    }
    executable = [];
  }

  // OCR screenshots repeat the stock name many times. Once the real mention
  // has produced an executable intent, a later screenshot duplicate must not
  // leave a contradictory persisted "no action" rejection for the same code.
  // Keep ambiguous-action/conditional issues untouched; this only removes the
  // redundant no-action audit row when the same direction already succeeded.
  const executableActionsByCodeFinal = new Map<string, Set<OrderSide>>();
  for (const intent of executable) {
    const set = executableActionsByCodeFinal.get(intent.code) ?? new Set<OrderSide>();
    set.add(intent.action);
    executableActionsByCodeFinal.set(intent.code, set);
  }
  const filteredIssues = issues.filter((issue) => {
    if (issue.reason !== "rejected_no_action") return true;
    const actionsForCode = executableActionsByCodeFinal.get(issue.code);
    return !actionsForCode?.has(issue.action as OrderSide);
  });

  return {
    executable,
    issues: filteredIssues,
    etfs: targetAnalysis.etfs,
    ...(ambiguousTargets.length > 0 ? { ambiguousTargets } : {}),
    ...(blockedTargetless ? { blockedTargetless } : {}),
  };
}

export function isEtfCode(code: string): boolean {
  return /^(51|52|56|58|59|15[89])/.test(code);
}

/**
 * The only trustworthy execution anchor is the crawl instant. Publication
 * time answers "when was this written", not "what price could we observe",
 * and must never be relabelled as an execution anchor.
 */
export type AnchorSource = "ingested_at" | null;

/**
 * Classification windows use the publication timestamp, while execution uses
 * the crawl timestamp. A message published shortly before the replay boundary
 * can still have been crawled just inside it, so the ledger query gets a
 * bounded left margin; the final anchor check below remains exact.
 */
export const PAPER_ANCHOR_LOOKBACK_MS = 60 * 60 * 1000;

export function paperLedgerLookbackStart(start: Date): Date {
  return new Date(start.getTime() - PAPER_ANCHOR_LOOKBACK_MS);
}

export type PaperRejectionReason =
  | "rejected_no_anchor"
  | "rejected_no_target"
  | "rejected_etf_only"
  | PaperIntentIssueReason;

export interface PaperRejectedIntent {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  signalContextVersion: number;
  action: TradingAction;
  code: string | null;
  name: string | null;
  parserVersion: string;
  reason: PaperRejectionReason;
  /**
   * The raw stock-name abbreviation from the source text when reason is
   * rejected_no_target (e.g. 神州 in 神州卖出). The execution layer binds it
   * to a uniquely-held position - a fact-based disambiguation, never a guess.
   */
  hintText?: string | null;
  /** The message instant (used as the trading day for a hinted position sell). */
  createdAt?: Date | null;
  /** Sell proportion from the source text (减半/减1/3); null = full quantity. */
  quantityRatio?: number | null;
}

export function paperRejectionKey(rejection: PaperRejectedIntent): string {
  const parts = [
    rejection.channelId,
    rejection.sourceTable,
    rejection.sourceId,
    rejection.parserVersion,
    rejection.signalContextVersion,
    rejection.action,
    rejection.code ?? "-",
    rejection.reason,
  ];
  if (rejection.reason === "rejected_no_target" && rejection.hintText) {
    parts.push(rejection.hintText);
  }
  return parts.join("|");
}

/**
 * A source row is executable only when the collector recorded the instant at
 * which it obtained the message. A null anchor remains visible in the rejection
 * audit but never reaches PaperSignal or the price engine.
 */
export function paperSourceAnchor(ingestedAt: Date | null): {
  signalAt: Date | null;
  anchorSource: AnchorSource;
  anchorMissing: boolean;
} {
  return {
    signalAt: ingestedAt,
    anchorSource: ingestedAt ? "ingested_at" : null,
    anchorMissing: ingestedAt == null,
  };
}

/**
 * How long a message keeps the subject of the sentence before it.
 *
 * 「减三分之一」 on its own has no subject: the stock is in the message
 * before it ("东方海洋减仓"). The replay reads the messages of a channel in
 * order, so the subject can be carried along the replay.
 */
export const INHERITED_TARGET_WINDOW_MS = 10 * 60_000;

/** What the last messages of a channel traded. */
export interface RecentTargetEntry {
  at: number;
  sourceId: string;
  intents: readonly PaperActionIntent[];
  /** An ambiguous target owns this turn and must not lend an older subject. */
  blocksInheritance?: boolean;
}

/**
 * The target of the action before this message.
 *
 * Three conditions, all of them needed:
 *   - the message itself names no stock at all (otherwise it is not
 *     anaphoric, it simply did not act);
 *   - the previous action of the channel named exactly one target (an
 *     ambiguous previous message carries no subject);
 *   - it is recent enough (the window above).
 *
 * Only the target is inherited. The direction always comes from the message
 * that carries the action - "减三分之一" says 减, and only 减.
 */
export function findInheritedTarget(
  history: ReadonlyArray<RecentTargetEntry>,
  currentAt: number,
  windowMs = INHERITED_TARGET_WINDOW_MS,
): PaperActionIntent | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const entry = history[i]!;
    if (currentAt - entry.at > windowMs) break;
    if (entry.at > currentAt) continue;
    if (entry.blocksInheritance) return null;
    if (entry.intents.length !== 1) continue;
    return entry.intents[0]!;
  }
  return null;
}

export interface PaperTradeLeg {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  signalContextVersion: number;
  /** Execution anchor: Message.ingestedAt or MessageHistory.ingestedAt only. */
  signalAt: Date | null;
  /** The trusted source of signalAt; null means no usable execution anchor. */
  anchorSource: AnchorSource;
  action: TradingAction;
  code: string;
  name: string;
  parserVersion: string;
  /** True when signalAt is missing; the order must surface as rejected_no_anchor. */
  anchorMissing: boolean;
  /** Conditional limit order (#79): percent above prevClose for a limit sell. */
  limitPercentAbovePrevClose?: number | null;
  /** Open-market sell (#80): fills at the day's open price. */
  atOpen?: boolean;
  /** Quantity proportion (sell ratio or buy add-back ratio); null = default. */
  quantityRatio?: number | null;
  /** Buy position size as a fraction of account totalValue (一成=0.1, 满仓=1). */
  targetNotionalRatio?: number | null;
  /** Which eligibility layer confirmed this leg (#53 provenance). */
  eligibilitySource?: string | null;
  /** Machine-readable eligibility reason for audit. */
  eligibilityReason?: string | null;
  /**
   * Empty-book close (持仓都取关 / 持仓：空仓): a sell with no stock of its own
   * that liquidates every position the account holds at this leg's instant.
   * The simulation expands it into one sell leg per held code at signal time.
   */
  emptyBook?: boolean;
  /**
   * An empty-book liquidation fill: take the observable price at the signal
   * minute, and when no one-minute bar covers it (a pre-open / off-hours
   * message) fall back to the day's close. The close is observable, so this
   * stays verifiable while a flat-book directive always fills.
   */
  closeFallback?: boolean;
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
 * `signalAt` is the crawl instant (`ingestedAt`) and nothing else. Publication
 * time may select a message for classification, but it never becomes a price
 * anchor. `anchorMissing` marks legacy rows whose crawl instant was never
 * recorded so they surface as `rejected_no_anchor` instead of being traded on
 * an invented timestamp.
 */
export interface PaperSourceMessage {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  signalContextVersion: number;
  channelName: string | null;
  kolNickname: string | null;
  content: string;
  ocrTexts: readonly string[];
  signalAt: Date | null;
  /** Which timestamp produced `signalAt`; see AnchorSource. */
  anchorSource: AnchorSource;
  anchorMissing: boolean;
  /**
   * Final buy/sell verdict after the rule ledger and the human override layer
   * are combined. The default loader fills this in while it already holds the
   * source rows, so collectTradeLegs does not issue a second ledger query for
   * the same messages. Tests that inject raw rows may omit it and fall back to
   * the durable resolver.
   */
  ledgerAction?: LedgerAction;
  /** Raw rule-ledger candidate before the override/digest layers. */
  ruleAction?: LedgerAction;
  /** Human override layer decision for this logical message, when present. */
  overrideKind?: OverrideKind | null;
  /** Confirmed ambiguous-target selections attached to that override. */
  overrideTargets?: {
    sourceHash: string;
    targets: ReadonlyArray<{
      start: number;
      end: number;
      hintText: string;
      code: string;
      name: string;
      action: "buy" | "sell";
      quantityRatio?: number;
      atOpen?: boolean;
      limitPercentAbovePrevClose?: number;
      targetNotionalRatio?: number;
    }>;
  } | null;
  /** Publication date in Beijing time (YYYY-MM-DD); null when unknown. */
  publishedDate?: string | null;
  /** Whether the channel is allowed to trade at all (#58 gate). */
  signalsEnabled?: boolean;
  /**
   * Final eligibility as decided by the unified #53 layer. When present,
   * collectTradeLegs trusts it and never re-decides; when absent (test rows
   * injected without the loader) the legacy rule/override combination is used.
   */
  eligibility?: PaperEligibility;
  /** 盘中 LLM 汇总对该消息的判定（#130 候选旁路落库用）。 */
  digestVerdict?: PaperDigestVerdict;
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
    /** false: 只读重放，不写候选旁路表（write=false 时使用）。 */
    recordCandidates?: boolean;
  }) => Promise<PaperSourceMessage[]>;
  /**
   * false: 只计算不落库。候选旁路表（PaperSignalCandidate）与模拟盘写入
   * 同开关，默认 true。
   */
  recordCandidates?: boolean;
  /** Coverage counters for the bounded anchorless scan. */
  onLoadStats?: (stats: PaperLoadStats) => void;
  /** Every ledger-approved message that cannot be executed is reported here. */
  onRejected?: (rejection: PaperRejectedIntent) => void;
  /**
   * Per-message decision source. Defaults to the durable classification ledger
   * plus the human override layer. Tests inject a fake runner.
   */
  resolveDecisions?: (params: {
    rows: readonly PaperSourceMessage[];
    ruleVersion: string;
  }) => Promise<Map<string, LedgerAction>>;
}

/**
 * A 90-day replay can span tens of thousands of source rows. Prisma expands
 * every `in` value into its own PostgreSQL bind parameter, and PostgreSQL
 * rejects a statement above 32767 binds. The ledger query uses the logical-id
 * list in three OR branches plus the live-id branch, so keep each chunk small
 * enough that the whole statement remains under that hard limit.
 */
export const LEDGER_QUERY_ID_CHUNK_SIZE = 5_000;

export function chunkIdsForLedgerQuery(ids: readonly string[]): string[][] {
  const unique = [...new Set(ids.filter((id) => id.length > 0))];
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += LEDGER_QUERY_ID_CHUNK_SIZE) {
    chunks.push(unique.slice(index, index + LEDGER_QUERY_ID_CHUNK_SIZE));
  }
  return chunks;
}

export async function loadEligibleChannelIds(channelIds?: readonly string[]): Promise<string[]> {
  if (channelIds && channelIds.length === 0) return [];
  const rows = await prisma.channel.findMany({
    where: {
      ...SIGNAL_TRADING_CHANNEL_WHERE,
      ...(channelIds?.length ? { id: { in: [...channelIds] } } : {}),
    },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((row) => row.id);
}

export interface PaperLedgerDecisionIdentity {
  channelId: string;
  sourceTable: string;
  sourceId: string;
  parserVersion: string;
  signalContextVersion: number;
}

/** Stable key for one channel-context ledger decision. */
export function paperLedgerDecisionKey(identity: PaperLedgerDecisionIdentity): string {
  return [
    identity.channelId,
    identity.sourceTable,
    identity.sourceId,
    identity.parserVersion,
    identity.signalContextVersion,
  ].join("|");
}

function sourceDecisionKey(row: PaperSourceMessage): string {
  return paperLedgerDecisionKey({
    channelId: row.channelId,
    sourceTable: row.sourceTable,
    sourceId: row.sourceId,
    parserVersion: PARSER_VERSION,
    signalContextVersion: row.signalContextVersion,
  });
}

const defaultLoadActiveChannelIds = loadEligibleChannelIds;

async function defaultLoadMessages(params: {
  start: Date;
  end: Date;
  channelIds: readonly string[];
  onLoadStats?: (stats: PaperLoadStats) => void;
  recordCandidates?: boolean;
}): Promise<PaperSourceMessage[]> {
  if (params.channelIds.length === 0) return [];
  const channelFilter = [...params.channelIds];
  const channels = await prisma.channel.findMany({
    where: { id: { in: channelFilter } },
    select: {
      id: true,
      name: true,
      kolNickname: true,
      signalContextVersion: true,
      signalsEnabled: true,
    },
  });
  const contextByChannel = new Map(
    channels.map((channel) => [channel.id, channel.signalContextVersion]),
  );
  const channelSignalsEnabled = new Map(
    channels.map((channel) => [channel.id, channel.signalsEnabled]),
  );
  const ledgerStart = paperLedgerLookbackStart(params.start);
  // The desk loads exactly what the durable classification ledger decided was
  // actionable, instead of scanning whole tables. Two consequences:
  //   1. A 90-day replay touches ~10k rows, not 320k, and never builds a single
  //      statement with an unbounded `in` list (see chunkIdsForLedgerQuery).
  //   2. Rows whose crawl instant was never recorded cannot be traded. They
  //      remain in the source set so collectTradeLegs can emit an explicit
  //      rejected_no_anchor audit row; publication time is never substituted.
  const ledgerRows = await prisma.signalClassification.findMany({
    where: {
      ruleVersion: PARSER_VERSION,
      messageAt: { gte: ledgerStart, lte: params.end },
      action: { in: ["buy", "sell"] },
      OR: channels.map((channel) => ({
        channelId: channel.id,
        signalContextVersion: channel.signalContextVersion,
      })),
    },
    select: {
      sourceTable: true,
      sourceId: true,
      channelId: true,
      signalContextVersion: true,
      action: true,
    },
  });

  const sourceContextKey = (channelId: string, sourceId: string) => `${channelId}|${sourceId}`;
  const liveContexts = new Map<string, number>();
  const historyContexts = new Map<string, number>();
  const liveRuleActions = new Map<string, LedgerAction>();
  const historyRuleActions = new Map<string, LedgerAction>();
  for (const row of ledgerRows) {
    const target = row.sourceTable === "MessageHistory" ? historyContexts : liveContexts;
    const key = sourceContextKey(row.channelId, row.sourceId);
    target.set(key, row.signalContextVersion);
    const actionTarget = row.sourceTable === "MessageHistory" ? historyRuleActions : liveRuleActions;
    actionTarget.set(key, row.action as LedgerAction);
  }

  // Human overrides sit above the rules: an operator may have promoted a
  // message the engine called noise into a real buy or sell. Those messages are
  // absent from the buy/sell ledger above, so they are requested explicitly.
  // Read overrides first, then resolve their canonical logical ids against the
  // source tables. The old order scanned the first 5,000 messages and then
  // looked for overrides, which silently lost every manual decision beyond the
  // page. A message that has already been archived remains addressable by its
  // originalMessageId and the archive row id.
  // Read every override kind, not just buy/sell: a manual "noise" decision must
  // be able to veto a ledger buy, and plan/review/watch must remove it from the
  // executable set. Only buy/sell overrides can resurrect a source row that the
  // ledger did not load, so only those ids need an explicit source lookup.
  // A manual buy/sell can only resurrect a message of a channel that still
  // accepts trades. Reading every override would let a channel with
  // signalsEnabled = false keep trading through the back door: its rule rows
  // are excluded above, but an old override row is not channel scoped.
  // SignalOverride carries only a messageId (no relation), so the channel
  // filter has to come from a join against the message table. Filtering in
  // JS after the fact would load every override on the platform per rebuild.
  const overrideRows = await prisma.$queryRaw<
    Array<{ messageId: string; kind: string; targetsJson: string | null }>
  >`
    SELECT o."messageId", o.kind, o."targetsJson"
    FROM "SignalOverride" AS o
    JOIN "Message" AS m ON m.id = o."messageId"
    WHERE m."channelId" = ANY(${channelFilter}::text[])
  `;
  const overrideByMessageId = new Map<string, OverrideKind>();
  const overrideTargetsByMessageId = new Map<
    string,
    NonNullable<PaperSourceMessage["overrideTargets"]>
  >();
  for (const row of overrideRows) {
    if (isOverrideKind(row.kind)) overrideByMessageId.set(row.messageId, row.kind);
    const parsed = parseStoredOverrideTargets(row.targetsJson);
    if (parsed) overrideTargetsByMessageId.set(row.messageId, parsed);
  }
  const overrideIds = [
    ...new Set(
      overrideRows
        .filter((row) => row.kind === "buy" || row.kind === "sell")
        .map((row) => row.messageId),
    ),
  ];
  if (overrideIds.length > 0) {
    for (const chunk of chunkIdsForLedgerQuery(overrideIds)) {
      const [live, archivedByOriginal, archivedById] = await Promise.all([
        prisma.message.findMany({
          where: {
            channelId: { in: channelFilter },
            id: { in: chunk },
            createdAt: { gte: ledgerStart, lte: params.end },
          },
          select: { id: true, channelId: true, channel: { select: { signalContextVersion: true } } },
        }),
        prisma.messageHistory.findMany({
          where: {
            channelId: { in: channelFilter },
            originalMessageId: { in: chunk },
            messageCreatedAt: { gte: ledgerStart, lte: params.end },
          },
          select: { id: true, originalMessageId: true, channelId: true },
        }),
        prisma.messageHistory.findMany({
          where: {
            channelId: { in: channelFilter },
            id: { in: chunk },
            messageCreatedAt: { gte: ledgerStart, lte: params.end },
          },
          select: { id: true, originalMessageId: true, channelId: true },
        }),
      ]);
      for (const row of live) {
        liveContexts.set(sourceContextKey(row.channelId, row.id), row.channel.signalContextVersion);
      }
      for (const row of [...archivedByOriginal, ...archivedById]) {
        historyContexts.set(
          sourceContextKey(row.channelId, row.id),
          contextByChannel.get(row.channelId) ?? 1,
        );
      }
    }
  }

  const rows: PaperSourceMessage[] = [];
  const liveLoaded = new Set<string>();

  let anchorlessCandidates = 0;
  let anchorlessLoaded = 0;

  for (const chunk of chunkIdsForLedgerQuery([...liveContexts.keys()].map((key) => key.slice(key.indexOf("|") + 1)))) {
    const found = await prisma.message.findMany({
      where: { id: { in: chunk }, createdAt: { gte: ledgerStart, lte: params.end } },
      select: {
        id: true,
        channelId: true,
        content: true,
        ingestedAt: true,
        createdAt: true,
        channel: { select: { name: true, kolNickname: true, signalContextVersion: true } },
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    });
    for (const row of found) {
      liveLoaded.add(row.id);
      const anchor = paperSourceAnchor(row.ingestedAt);
      if (anchor.signalAt == null) {
        if (row.createdAt >= params.start && row.createdAt <= params.end) {
          anchorlessCandidates += 1;
          anchorlessLoaded += 1;
        } else {
          continue;
        }
      } else if (anchor.signalAt < params.start || anchor.signalAt > params.end) {
        continue;
      }
      const source = {
        sourceTable: "Message",
        sourceId: row.id,
        messageId: row.id,
        originalMessageId: null,
        channelId: row.channelId,
        signalContextVersion:
          liveContexts.get(sourceContextKey(row.channelId, row.id)) ?? row.channel.signalContextVersion,
        channelName: row.channel.name,
        kolNickname: row.channel.kolNickname,
        content: row.content,
        ocrTexts: row.imagesList
          .map((image) => image.ocrText?.trim())
          .filter((text): text is string => Boolean(text)),
        ruleAction: liveRuleActions.get(sourceContextKey(row.channelId, row.id)) ?? null,
        overrideKind: overrideByMessageId.get(row.id) ?? null,
        overrideTargets: overrideTargetsByMessageId.get(row.id) ?? null,
        publishedDate: beijingDateLabel(row.createdAt),
        signalsEnabled: channelSignalsEnabled.get(row.channelId) ?? true,
        ...anchor,
      } satisfies PaperSourceMessage;
      rows.push(source);
    }
  }

  for (const chunk of chunkIdsForLedgerQuery([...historyContexts.keys()].map((key) => key.slice(key.indexOf("|") + 1)))) {
    const found = await prisma.messageHistory.findMany({
      where: {
        id: { in: chunk },
        messageCreatedAt: { gte: ledgerStart, lte: params.end },
      },
      select: {
        id: true,
        originalMessageId: true,
        channelId: true,
        content: true,
        messageCreatedAt: true,
        ingestedAt: true,
        imagesJson: true,
        channelName: true,
      },
    });
    for (const row of found) {
      // A live copy owns the logical message exactly once.
      if (liveLoaded.has(row.originalMessageId)) continue;
      const anchor = paperSourceAnchor(row.ingestedAt);
      if (anchor.signalAt == null) {
        if (row.messageCreatedAt >= params.start && row.messageCreatedAt <= params.end) {
          anchorlessCandidates += 1;
          anchorlessLoaded += 1;
        } else {
          continue;
        }
      } else if (anchor.signalAt < params.start || anchor.signalAt > params.end) {
        continue;
      }
      const source = {
        sourceTable: "MessageHistory",
        sourceId: row.id,
        messageId: null,
        originalMessageId: row.originalMessageId,
        channelId: row.channelId,
        signalContextVersion:
          historyContexts.get(sourceContextKey(row.channelId, row.id))
          ?? contextByChannel.get(row.channelId)
          ?? 1,
        channelName: row.channelName,
        kolNickname: null,
        content: row.content,
        ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
        ruleAction: historyRuleActions.get(sourceContextKey(row.channelId, row.id)) ?? null,
        overrideKind: overrideByMessageId.get(row.originalMessageId) ?? null,
        overrideTargets: overrideTargetsByMessageId.get(row.originalMessageId) ?? null,
        publishedDate: beijingDateLabel(row.messageCreatedAt),
        signalsEnabled: channelSignalsEnabled.get(row.channelId) ?? true,
        ...anchor,
      } satisfies PaperSourceMessage;
      rows.push(source);
    }
  }

  params.onLoadStats?.({
    anchorlessCandidates,
    anchorlessLoaded,
    anchorlessTruncated: 0,
    anchorlessPoolSaturated: false,
  });

  // Ledger rows are fetched only for the channel's current context. Overrides
  // are intentionally allowed to resurrect an archived message, but their
  // execution context is the current channel identity. Drop stale ledger rows
  // that were requested before a concurrent context bump.
  const inContext = rows.filter((row) => {
    const context = contextByChannel.get(row.channelId);
    if (context == null || row.signalContextVersion === context) return true;
    return false;
  });

  // One pass over the unified #53 eligibility layer: channel gate, then the
  // human override, then the intraday digest, then the rule candidate. The
  // digest covers the whole replay window in one load instead of one query
  // per session per channel.
  const sessionDates = [
    ...new Set(
      inContext
        .map((row) => row.publishedDate)
        .filter((date): date is string => Boolean(date)),
    ),
  ];
  const digestLayers = await loadPaperDigestLayers({ sessionDates });
  const resolved = inContext.map((row) => {
    const logicalId = row.originalMessageId ?? row.sourceId;
    const coverage = resolvePaperDigestCoverage({
      layers: digestLayers,
      channelId: row.channelId,
      channelName: row.channelName,
      publishedAt: row.signalAt,
      logicalId,
    });
    const eligibility = decidePaperEligibility({
      signalsEnabled: row.signalsEnabled ?? true,
      ruleAction: row.ruleAction ?? null,
      override: row.overrideKind ?? null,
      digest: coverage.verdict,
      publishedDate: row.publishedDate ?? null,
    });
    return { ...row, ledgerAction: eligibility.action, eligibility, digestVerdict: coverage.verdict };
  });

  // #130 旁路落库：每一条规则买卖候选都记一行，无论是否可执行。
  // 纯旁路：失败绝不能影响模拟盘重放，所以这里吞掉异常并只记日志。
  if (params.recordCandidates !== false) {
    try {
      await recordPaperSignalCandidates({
        rows: resolved
          .filter((row) => row.eligibility != null)
          .map((row) => ({
            channelId: row.channelId,
            channelName: row.channelName,
            kolNickname: row.kolNickname,
            messageId: row.originalMessageId ?? row.sourceId,
            sourceTable: row.sourceTable,
            sourceId: row.sourceId,
            signalContextVersion: row.signalContextVersion,
            ruleAction: row.ruleAction ?? null,
            publishedDate: row.publishedDate ?? null,
            signalAt: row.signalAt,
            digestVerdict: row.digestVerdict ?? "no_digest",
            eligibility: row.eligibility!,
            content: [row.content, ...row.ocrTexts].filter(Boolean).join("\n"),
          })),
        resolveSubject: (row) => {
          const action = row.ruleAction === "buy" || row.ruleAction === "sell" ? row.ruleAction : null;
          if (!action) {
            return {
              subjectResolved: false,
              subjectCode: null,
              subjectName: null,
              subjectNote: "no_rule_action",
            };
          }
          const analysis = analyzePaperActionIntents(
            row.content ?? "",
            row.channelName ?? null,
            row.kolNickname ?? null,
            action,
          );
          return paperCandidateSubject(analysis as PaperCandidateAnalysisLike);
        },
        ruleVersion: PARSER_VERSION,
      });
    } catch (error) {
      console.error("[paper-signal-candidates] record failed", error);
    }
  }

  return resolved;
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

  // A long replay must never put tens of thousands of ids into one statement:
  // Prisma expands each `in` member into its own bind parameter and PostgreSQL
  // refuses statements above 32767 binds. Fetch both id sets in bounded chunks.
  const loadLedger = async () => {
    const seen = new Set<string>();
    const rows: Array<{
      channelId: string;
      sourceTable: string;
      sourceId: string;
      ruleVersion: string;
      signalContextVersion: number;
      messageId: string | null;
      originalMessageId: string | null;
      action: string | null;
    }> = [];
    for (const ids of chunkIdsForLedgerQuery([...logicalIds, ...liveSourceIds])) {
      const chunk = await prisma.signalClassification.findMany({
        where: { ruleVersion, sourceId: { in: ids } },
        select: {
          channelId: true,
          sourceTable: true,
          sourceId: true,
          ruleVersion: true,
          signalContextVersion: true,
          messageId: true,
          originalMessageId: true,
          action: true,
        },
      });
      for (const row of chunk) {
        const key = paperLedgerDecisionKey({
          channelId: row.channelId,
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          parserVersion: row.ruleVersion,
          signalContextVersion: row.signalContextVersion,
        });
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
    }
    // Archive rows are addressed by the logical id they came from, so a second
    // pass on `originalMessageId` keeps history-only messages reachable.
    for (const ids of chunkIdsForLedgerQuery(logicalIds)) {
      const chunk = await prisma.signalClassification.findMany({
        where: { ruleVersion, sourceTable: "MessageHistory", originalMessageId: { in: ids } },
        select: {
          channelId: true,
          sourceTable: true,
          sourceId: true,
          ruleVersion: true,
          signalContextVersion: true,
          messageId: true,
          originalMessageId: true,
          action: true,
        },
      });
      for (const row of chunk) {
        const key = paperLedgerDecisionKey({
          channelId: row.channelId,
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          parserVersion: row.ruleVersion,
          signalContextVersion: row.signalContextVersion,
        });
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
    }
    return rows;
  };

  const loadOverrides = async () => {
    const rows: Array<{ messageId: string; kind: string }> = [];
    for (const ids of chunkIdsForLedgerQuery(logicalIds)) {
      const chunk = await prisma.signalOverride.findMany({
        where: { messageId: { in: ids } },
        select: { messageId: true, kind: true },
      });
      rows.push(...chunk);
    }
    return rows;
  };

  const [ledger, overrides] = await Promise.all([loadLedger(), loadOverrides()]);

  const overrideByLogicalId = new Map<string, OverrideKind>();
  for (const row of overrides) {
    if (isOverrideKind(row.kind)) overrideByLogicalId.set(row.messageId, row.kind);
  }

  const byIdentity = new Map<string, LedgerAction>();
  for (const row of ledger) {
    const logicalId = row.originalMessageId ?? row.messageId ?? row.sourceId;
    const identity = paperLedgerDecisionKey({
      channelId: row.channelId,
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      parserVersion: row.ruleVersion,
      signalContextVersion: row.signalContextVersion,
    });
    byIdentity.set(identity, row.action as LedgerAction);
    if (logicalId) {
      const logicalKey = `${row.channelId}|${row.signalContextVersion}|logical|${logicalId}`;
      if (!byIdentity.has(logicalKey)) byIdentity.set(logicalKey, row.action as LedgerAction);
    }
  }

  for (const row of rows) {
    const logicalId = row.originalMessageId ?? row.sourceId;
    const decisionKey = sourceDecisionKey(row);
    const logicalKey = `${row.channelId}|${row.signalContextVersion}|logical|${logicalId}`;
    const direct = byIdentity.get(decisionKey);
    const fallback = byIdentity.get(logicalKey);
    // A direct row beats the logical fallback, but never erase an existing
    // verdict: a malformed duplicate must not turn a decided signal into null.
    const ruleAction = direct !== undefined ? direct : fallback;
    const resolved = resolveFinalSignalAction(
      ruleAction ?? null,
      overrideByLogicalId.get(logicalId),
    );
    if (resolved !== undefined || !decisions.has(decisionKey)) {
      decisions.set(decisionKey, resolved === undefined ? null : resolved);
    }
  }

  return decisions;
}

/**
 * 遍历频道消息，产出「可用」的成交腿（只保留分类账判定为买卖的行）。
 * Source rows come from both the live Message table and the MessageHistory
 * archive; the live row wins when the same logical message exists in both.
 *
 * Only rows with a recorded crawl instant become trade legs. The other
 * ledger-approved outcomes are emitted through `onRejected`, so missing
 * anchors, missing targets and ETF-only messages remain auditable without
 * reaching the price engine.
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
    ...(deps.recordCandidates === false ? { recordCandidates: false } : {}),
  });
  const activeSet = new Set(activeChannelIds);
  const filtered = rows.filter((row) => activeSet.has(row.channelId));
  if (filtered.length === 0) return [];

  // The default loader already combines the rule ledger with human overrides.
  // Only rows injected by tests or older callers that lack `ledgerAction` need a
  // resolver pass. Passing the full set would restore the second ledger query
  // this field was added to remove.
  const unresolvedRows = filtered.filter((row) => row.ledgerAction === undefined);
  const decisions = unresolvedRows.length === 0
    ? new Map<string, LedgerAction>()
    : await resolveDecisions({ rows: unresolvedRows, ruleVersion: PARSER_VERSION });

  const ordered = filtered.slice().sort((a, b) => {
    if (a.channelId !== b.channelId) return a.channelId.localeCompare(b.channelId);
    const at = (a.signalAt?.getTime() ?? Number.POSITIVE_INFINITY)
      - (b.signalAt?.getTime() ?? Number.POSITIVE_INFINITY);
    if (at !== 0) return at;
    if (a.sourceTable !== b.sourceTable) return a.sourceTable === "Message" ? -1 : 1;
    return a.sourceId.localeCompare(b.sourceId);
  });

  const legs: PaperTradeLeg[] = [];
  const emitted = new Set<string>();
  // The discourse state: what the last messages of each channel traded. A
  // short message often has no subject of its own, and the subject of the
  // sentence before it is the only thing that says which stock it is about.
  const recentTargets = new Map<string, RecentTargetEntry[]>();
  // Logical identity of each source message already replayed. A live row and
  // its archive copy share originalMessageId, so this collapses them without
  // collapsing two genuinely separate posts that happen to read alike.
  // Content fingerprinting was wrong here: a KOL re-posts identical wording
  // on different days and those are two real trades, not a duplicate ingest.
  const seenLogical = new Set<string>();
  const seenSameDayContent = new Set<string>();


/**
 * Pull the stock-name abbreviation out of a sell text. The action words are
 * stripped first so 神州减半 yields 神州, not 神州减半; the candidate must be a
 * real stock-name prefix in the dictionary, so KOL names and chatter fall out
 * naturally.
 */
function sellHintToken(text: string): string | null {
  const cleaned = text
    .replace(/\s+/g, "")
    .replace(
      /(卖出|减半|清仓|止盈|止损|走了|走了吧|减了|减仓|减一半|全部|一半|清仓了)/g,
      " ",
    );
  const runs = cleaned.match(/[一-龥]{2,4}/g) ?? [];
  const common = new Set([
    "卖出", "减持", "清仓", "止盈", "止损", "全部", "一半", "今天",
    "明日", "开盘", "收盘", "没有", "可以", "考虑", "如果", "已经", "现在",
  ]);
  for (const run of runs) {
    if (common.has(run)) continue;
    for (const len of [4, 3, 2]) {
      if (run.length < len) continue;
      const token = run.slice(0, len);
      if (!common.has(token) && stockCandidatesByPrefix(token).length > 0) {
        return token;
      }
    }
  }
  return null;
}

  // An empty-book close (持仓都取关 / 持仓全部取关 / 全部取关 / 持仓：空仓): a
  // sell with no stock of its own that liquidates the whole book. It mirrors
  // the holdings-statement EMPTY_BOOK_RE so the trade replay treats the same
  // phrasing as a full close instead of a no-target rejection.
  const EMPTY_BOOK_RE =
    /(?:全部|持仓都|全部持仓|持仓)[^。；\n]{0,10}(?:取关|卖出|清仓|全部卖出|卖光|落袋)/;

  // 2026-12-30 (#138)：规则层现在把「我清仓了 / 已清仓 / 全部清仓 / 今天全清了 /
  // 卖完了 / 全卖了 / 清空 / 已空仓 / 空仓了 / 一键清仓」这类**无标的**的本人已执行
  // 整本清仓判为 sell（matchEmptyBookClose，与 detectTradingSignals 同一把尺子）。
  // 这里复用同一个判定，让 emptyBook 分支对它们真正生效。带标的的清仓
  // （「宁波东力清仓了」）不走这里：消息里有股票名就交给下面的普通单票卖出路径，
  // 否则整本清仓会把单票清仓替换掉。条件句 / 计划 / 提问 / 转述他人在规则层已被挡住，
  // 规则动作不会是 sell，这里自然不会命中。
  const isEmptyBookClose = (content: string, channelName?: string | null, kolNickname?: string | null): boolean => {
    if (EMPTY_BOOK_RE.test(content)) return true;
    const prepared = prepareSignalText(
      normalizeHtmlWhitespace(content ?? ""),
      channelName,
      kolNickname,
    );
    if (findStockMentionsInText(prepared).length > 0) return false;
    // 第二个参数传原文：互动块 / 聊天记录开头的门禁要看未遮罩的原文，与规则层一致。
    return matchEmptyBookClose(prepared, normalizeHtmlWhitespace(content ?? ""), {
      channelName,
      kolNickname,
    }) !== null;
  };

  /**
   * Validate the admin's stored ambiguous-target choices against the current
   * text. A selection is only usable when its offsets still point at the same
   * hint token and the chosen code is still one of that occurrence's
   * candidates. Anything else is stale - the message was edited, the stock
   * dictionary moved, or the JSON was forged - and must never become a trade.
   */
  const resolveStoredOverrideTargets = (
    row: PaperSourceMessage,
    content: string,
    action: TradingAction,
  ): {
    intents: PaperActionIntent[];
    /** start|end ranges whose stored selection passed every check. */
    confirmedRanges: Set<string>;
    stale: number;
    /** First stale cause, for the audit log only. */
    staleReason?: string;
  } => {
    const stored = row.overrideTargets;
    const intents: PaperActionIntent[] = [];
    const confirmedRanges = new Set<string>();
    let stale = 0;
    if (!stored || stored.targets.length === 0) return { intents, confirmedRanges, stale };
    if (action !== "buy" && action !== "sell") return { intents, confirmedRanges, stale };
    let staleReason: string | undefined;
    // The selection was confirmed against one exact text snapshot. If the
    // message (or its OCR, or the channel name the parser saw) changed since,
    // the whole choice is void and must be re-confirmed, even when the old
    // offsets still happen to land on a candidate list.
    if (stored.sourceHash) {
      const liveHash = buildOverrideSourceFingerprint({
        content: row.content ?? "",
        ocrTexts: row.ocrTexts ?? [],
        channelName: row.channelName ?? null,
        kolNickname: row.kolNickname ?? null,
        parserVersion: PARSER_VERSION,
      });
      if (liveHash !== stored.sourceHash) {
        stale = stored.targets.length;
        return { intents, confirmedRanges, stale, staleReason: "reason=source-hash-mismatch" };
      }
    }
    const occurrences = analyzeAmbiguousTargetOccurrences(
      content,
      row.channelName,
      row.kolNickname,
      action,
    );
    const byRange = new Map(occurrences.map((occurrence) => [
      `${occurrence.start}|${occurrence.end}`,
      occurrence,
    ]));
    for (const target of stored.targets) {
      const occurrence = byRange.get(`${target.start}|${target.end}`);
      if (!occurrence) {
        stale += 1;
        staleReason ??= `reason=offsets-moved at=${target.start}-${target.end}`;
        continue;
      }
      if (occurrence.hintText !== target.hintText || occurrence.action !== target.action) {
        stale += 1;
        staleReason ??= `reason=hint-mismatch at=${target.start}-${target.end}`;
        continue;
      }
      if (!occurrence.candidates.some((candidate) => candidate.code === target.code)) {
        stale += 1;
        staleReason ??= `reason=candidate-gone at=${target.start}-${target.end}`;
        continue;
      }
      confirmedRanges.add(`${occurrence.start}|${occurrence.end}`);
      intents.push({
        code: target.code,
        name: target.name,
        action: target.action,
        ...(target.limitPercentAbovePrevClose != null
          ? { limitPercentAbovePrevClose: target.limitPercentAbovePrevClose }
          : {}),
        ...(target.atOpen ? { atOpen: true } : {}),
        // Re-derive the proportion from the live text: an edited message must
        // not keep a share ratio that no longer appears in it.
        ...(occurrence.quantityRatio != null ? { quantityRatio: occurrence.quantityRatio } : {}),
        ...(occurrence.targetNotionalRatio != null
          ? { targetNotionalRatio: occurrence.targetNotionalRatio }
          : {}),
      });
    }
    return { intents, confirmedRanges, stale, ...(staleReason ? { staleReason } : {}) };
  };

  const reportRejection = (
    row: PaperSourceMessage,
    action: TradingAction,
    reason: PaperRejectionReason,
    code: string | null = null,
    name: string | null = null,
    hintText: string | null = null,
    quantityRatio: number | null = null,
  ) => {
    deps.onRejected?.({
      sourceTable: row.sourceTable,
      sourceId: row.sourceId,
      messageId: row.messageId,
      originalMessageId: row.originalMessageId,
      channelId: row.channelId,
      signalContextVersion: row.signalContextVersion,
      action,
      code,
      name,
      parserVersion: PARSER_VERSION,
      reason,
      ...(hintText ? { hintText } : {}),
      ...(quantityRatio != null ? { quantityRatio } : {}),
      createdAt: row.signalAt ?? null,
    });
  };

  const pushLegs = (
    row: PaperSourceMessage,
    at: Date,
    intents: readonly PaperActionIntent[],
  ) => {
    for (const intent of intents) {
      const action = intent.action;
      const key = [
        row.channelId,
        row.signalContextVersion,
        row.sourceTable,
        row.sourceId,
        intent.code,
        action,
      ].join("|");
      if (emitted.has(key)) continue;
      emitted.add(key);
      legs.push({
        sourceTable: row.sourceTable,
        sourceId: row.sourceId,
        messageId: row.messageId,
        originalMessageId: row.originalMessageId,
        channelId: row.channelId,
        signalContextVersion: row.signalContextVersion,
        signalAt: at,
        anchorSource: row.anchorSource,
        action,
        code: intent.code,
        name: intent.name,
        parserVersion: PARSER_VERSION,
        anchorMissing: false,
        ...(intent.limitPercentAbovePrevClose != null
          ? { limitPercentAbovePrevClose: intent.limitPercentAbovePrevClose }
          : {}),
        ...(intent.atOpen ? { atOpen: true } : {}),
        ...(intent.quantityRatio != null ? { quantityRatio: intent.quantityRatio } : {}),
        ...(intent.targetNotionalRatio != null ? { targetNotionalRatio: intent.targetNotionalRatio } : {}),
        eligibilitySource: row.eligibility?.source ?? null,
        eligibilityReason: row.eligibility?.reason ?? null,
      });
    }
  };

  for (const row of ordered) {
    // Rows resolved by the loader already carry the unified eligibility
    // decision (#53); rows injected without it (tests, older callers) fall
    // back to the durable rule+override combination.
    const eligibility = row.eligibility;
    const content = [row.content, ...row.ocrTexts].filter(Boolean).join("\n");
    // An empty-book sell (持仓都取关 / 持仓：空仓) is an absolute liquidation
    // directive: it must not be vetoed by the eligibility layer. Check it
    // before the action gate, using the rule action from the ledger.
    const ruleAction = eligibility
      ? eligibility.action
      : row.ledgerAction !== undefined
        ? row.ledgerAction
        : decisions.get(sourceDecisionKey(row)) ?? null;
    if (ruleAction === "sell" && isEmptyBookClose(content, row.channelName, row.kolNickname)) {
      if (row.signalAt == null) {
        reportRejection(row, "sell", "rejected_no_anchor");
        continue;
      }
      const key = [row.channelId, row.signalContextVersion, row.sourceTable, row.sourceId, "", "sell"].join("|");
      if (!emitted.has(key)) {
        emitted.add(key);
        legs.push({
          sourceTable: row.sourceTable,
          sourceId: row.sourceId,
          messageId: row.messageId,
          originalMessageId: row.originalMessageId,
          channelId: row.channelId,
          signalContextVersion: row.signalContextVersion,
          signalAt: row.signalAt,
          anchorSource: row.anchorSource,
          action: "sell",
          code: "",
          name: "",
          parserVersion: PARSER_VERSION,
          anchorMissing: false,
          emptyBook: true,
          eligibilitySource: row.eligibility?.source ?? null,
          eligibilityReason: row.eligibility?.reason ?? null,
        });
      }
      continue;
    }

    const action = ruleAction;
    // An ineligible row is invisible to the replay: it must neither dedupe a
    // later eligible copy (seenLogical) nor lend its subject to the next
    // message (recentTargets).
    if (action !== "buy" && action !== "sell") continue;

    const logicalId = [
      row.channelId,
      row.signalContextVersion,
      row.originalMessageId ?? row.sourceId,
    ].join("|");
    if (seenLogical.has(logicalId)) continue;
    seenLogical.add(logicalId);

    if (!content.trim()) {
      reportRejection(row, action, "rejected_no_target");
      continue;
    }

    const normalizedForDedupe = normalizeHtmlWhitespace(content)
      .replace(/^[#＃]+/, "")
      .replace(/\s+/g, "");
    // Only dedupe rows that have a real Beijing-day anchor. An anchorless row
    // must still reach the anchor gate and produce its own audit rejection;
    // grouping all anchorless copies under an empty date would hide them.
    if (row.signalAt) {
      const sameDayKey = [
        row.channelId,
        beijingDateLabel(row.signalAt),
        normalizedForDedupe,
      ].join("|");
      if (seenSameDayContent.has(sameDayKey)) continue;
      seenSameDayContent.add(sameDayKey);
    }

    const intents = analyzePaperActionIntents(
      content,
      row.channelName,
      row.kolNickname,
      action,
    );
    const channelHistory = recentTargets.get(row.channelId) ?? [];
    channelHistory.push({
      at: row.signalAt?.getTime() ?? 0,
      sourceId: row.sourceId,
      intents: intents.executable,
      blocksInheritance: (intents.ambiguousTargets?.length ?? 0) > 0,
    });
    while (channelHistory.length > 5) channelHistory.shift();
    recentTargets.set(row.channelId, channelHistory);
    for (const issue of intents.issues) {
      reportRejection(row, issue.action, issue.reason, issue.code, issue.name);
    }
    // The admin may have already confirmed one or more ambiguous targets for
    // this exact message. Verified selections are executable; every remaining
    // ambiguous occurrence keeps its own rejection so the gap stays auditable.
    const storedTargets = resolveStoredOverrideTargets(row, content, action);
    const ambiguousOccurrences = analyzeAmbiguousTargetOccurrences(
      content,
      row.channelName,
      row.kolNickname,
      action,
    );
    for (const occurrence of ambiguousOccurrences) {
      if (storedTargets.confirmedRanges.has(`${occurrence.start}|${occurrence.end}`)) continue;
      reportRejection(
        row,
        occurrence.action,
        "rejected_no_target",
        null,
        null,
        occurrence.hintText,
        occurrence.quantityRatio ?? null,
      );
    }
    if (storedTargets.stale > 0) {
      // A stored choice that no longer matches the live text must never trade.
      // Keep it visible in the log: the gap needs an admin re-confirmation.
      console.warn(
        `[PAPER][override-target-stale] channel=${row.channelId} source=${row.sourceId} ` +
          `message=${row.messageId} stale=${storedTargets.stale} ` +
          `${storedTargets.staleReason ?? ""}`.trim(),
      );
    }
    // A confirmed ambiguous target is a trade in its own right. It must be
    // pushed alongside anything the free-text parser found, because the
    // ambiguous occurrence never enters analyzePaperActionIntents().executable.
    // A stale selection (source text moved, candidate removed) stays out: it
    // is logged for audit and its occurrence keeps its rejection below.
    const executableWithOverrides = [...intents.executable, ...storedTargets.intents];
    if (intents.blockedTargetless) {
      reportRejection(row, action, intents.blockedTargetless.reason);
      continue;
    }
    if (
      executableWithOverrides.length === 0 &&
      intents.issues.length === 0 &&
      (intents.ambiguousTargets?.length ?? 0) === 0
    ) {
      // The message names no stock: the subject is the one of the message
      // before it ("东方海洋减仓" / "减三分之一").
      const inherited = findInheritedTarget(
        channelHistory.slice(0, -1),
        row.signalAt?.getTime() ?? 0,
      );
      if (inherited) {
        // Only the target is inherited. The direction and the ratio must come
        // from the current message: "买入贵州茅台" then "减半" is a half sell,
        // never a replay of the buy's direction/size.
        const normalized = normalizeHtmlWhitespace(content ?? "");
        const prepared = prepareSignalText(normalized, row.channelName, row.kolNickname);
        const ratio = action === "sell" ? sellRatioAt(prepared, 0, prepared.length) : null;
        const buyRatio = action === "buy" ? buyRatioAt(prepared, 0, prepared.length) : null;
        const heldShareRatio =
          action === "buy" &&
          buyRatio != null &&
          isHeldShareBuyRatio(prepared, 0, prepared.length)
            ? buyRatio
            : null;
        const targetRatio =
          action === "buy" && buyRatio != null && heldShareRatio == null
            ? buyRatio
            : null;
        // An inherited target must not smuggle an anchorless row past the
        // anchor gate: without a crawl instant there is no tradeable price, so
        // the same rejection as an explicit target applies here.
        if (row.signalAt == null) {
          reportRejection(row, action, "rejected_no_anchor", inherited.code, inherited.name);
          continue;
        }
        const history = channelHistory[channelHistory.length - 2];
        console.log(
          `[PAPER][inherited] channel=${row.channelId} target=${inherited.code} ` +
            `action=${action} from=${history?.sourceId ?? "?"}`,
        );
        pushLegs(row, row.signalAt, [
          {
            code: inherited.code,
            name: inherited.name,
            action,
            ...(ratio != null ? { quantityRatio: ratio } : {}),
            ...(heldShareRatio != null ? { quantityRatio: heldShareRatio } : {}),
            ...(targetRatio != null ? { targetNotionalRatio: targetRatio } : {}),
          },
        ]);
        continue;
      }
    }
    if (executableWithOverrides.length === 0) {
      const etf = intents.etfs[0];
      if (etf && intents.issues.length === 0 && (intents.ambiguousTargets?.length ?? 0) === 0) {
        reportRejection(row, action, "rejected_etf_only", etf.code, etf.name);
      } else if (intents.issues.length === 0 && (intents.ambiguousTargets?.length ?? 0) === 0) {
        // A sell that names an abbreviation (神州) the dictionary cannot
        // resolve uniquely still carries the raw token for the execution
        // layer, which can bind it to a uniquely-held position.
        const hint = action === "sell" ? sellHintToken(content) : null;
        // A hinted sell like "电科我减半先" carries its proportion too; the
        // position-alias path must not silently full-liquidate a 减半.
        const ratio = action === "sell" ? sellRatioAt(content, 0, content.length) : null;
        reportRejection(row, action, "rejected_no_target", null, null, hint, ratio);
      }
      continue;
    }
    if (row.signalAt == null) {
      for (const intent of executableWithOverrides) {
        reportRejection(row, intent.action, "rejected_no_anchor", intent.code, intent.name);
      }
      continue;
    }

    pushLegs(row, row.signalAt, executableWithOverrides);
  }

  return legs;
}
