import type { IndexQuote, LimitUpStock, StockRankRow } from "@/lib/market-data";

/**
 * 盘后复盘报告(v2)—— 对齐「盘后复盘 · A股每日观察」的版式。
 * 结构:01 今日定调 → 02 指数仪表盘 → 03 阶段对比 → 04 涨跌主线 →
 *       05 多空线索 → 06 活跃与承压方向 → 07 情绪力度 → 08 主力净流入 →
 *       09 成交额榜 → 10 涨停梯队 → 11 次日观察重点
 */

export interface RecapConclusion {
  /** 指数结构 / 题材结构 / 风险结构 */
  dimension: string;
  /** 一句话结论,如「沪平深弱，成长回吐」 */
  headline: string;
  detail: string;
  /** 情绪标签,如「指数分化」 */
  tag: string;
}

export interface RecapLine {
  label: string;
  text: string;
}

export interface RecapSide {
  title: string;
  bullets: RecapLine[];
  stocks: { name: string; code: string; changePct: number | null }[];
}

export interface RecapSector {
  name: string;
  /** 涨跌幅 %;取不到时为 null(前端改显示家数) */
  changePct: number | null;
  /** 涨停/跌停家数 */
  count: number | null;
}

export interface RecapSentimentPoint {
  date: string;
  score: number;
}

/**
 * 一条大V观点。
 *
 * 这块是复盘里唯一会变的部分：行情事实收盘后就定了，但收评到次日开盘前
 * 各群还会持续聊复盘。所以它单独存、单独按增量刷新，
 * 不需要把整份报告重新生成一遍。
 */
export interface RecapKolInsight {
  /** 频道名 */
  channel: string;
  /** 这条观点的要点 */
  viewpoint: string;
  /** 偏多 / 偏空 / 中性 / 分歧 */
  tone: string;
  /** 这条观点被提及的次数，同一观点合并计数 */
  mentions: number;
}

/** 竞价风向标的一行。 */
export interface RecapAuctionRow {
  code: string;
  name: string;
  /** 集合竞价涨跌幅(%) */
  auctionPct: number | null;
  tags: string[];
}

/** 龙虎榜的一行。 */
export interface RecapDragonTigerRow {
  code: string;
  name: string;
  changePct: number | null;
  /** 净买入(元) */
  netValue: number | null;
  limitReason: string | null;
  rangeDays: number | null;
  /** 机构净买入(元) */
  orgNetValue: number | null;
}

/** 一个游资席位。 */
export interface RecapSeatRow {
  name: string;
  netValue: number | null;
  stocks: { code: string; name: string; netValue: number | null }[];
}

export interface DailyRecapReport {
  /** 2026-10-26 */
  date: string;
  /** 星期一 */
  weekday: string;
  /** 科技回吐，高低切换 */
  title: string;
  subtitle: string;
  /** 头部标签,如「修复回撤 · 结构分化」 */
  badges: string[];

  /** 01 今日定调 · 三个核心结论 */
  conclusions: RecapConclusion[];

  /** 情绪判断 */
  sentiment: {
    score: number;
    label: string;
    headline: string;
    detail: string;
    /** The score the correction sits on (the temperature of the market). */
    base?: number;
    /** What moved the score, so the number can be read. */
    factors?: { label: string; points: number; detail: string }[];
  };

  /** 02 指数仪表盘 */
  indices: IndexQuote[];
  /** 全市场成交额(元) */
  marketTurnover: number | null;
  /** 成交额环比描述(LLM 写) */
  turnoverDeltaText: string | null;
  breadth: {
    up: number | null;
    down: number | null;
    flat: number | null;
    limitUp: number | null;
    limitDown: number | null;
    brokenLimitUp: number | null;
    sealRate: number | null;
    advanceRatio: number | null;
    upDownRatio: number | null;
  };

  /** 03 阶段对比 · 近 6 个交易日情绪轨迹 */
  sentimentHistory: RecapSentimentPoint[];
  sentimentHistoryNote: string;

  /** 04 涨跌主线 */
  strongLine: RecapSide;
  weakLine: RecapSide;

  /** 05 多空线索 */
  longShort: {
    support: RecapLine[];
    constraint: RecapLine[];
    risk: RecapLine[];
  };

  /** 06 今日活跃与承压方向 */
  activeSectors: RecapSector[];
  weakSectors: RecapSector[];

  /** 07 情绪力度观察 */
  sentimentStrength: {
    advanceRatio: number | null;
    sealRate: number | null;
    maxHeight: number;
    maxHeightStock: string | null;
    upDownRatio: number | null;
    /** 昨天的板推出了多少(晋级率) */
    promotionRate?: number | null;
  };

  /** 08 主力净流入榜 */
  mainInflowTop: StockRankRow[];
  /** 09 成交额榜 */
  turnoverTop: StockRankRow[];

  /** 10 涨停梯队与市场高度 */
  limitUpGroups: { height: number; count: number; stocks: LimitUpStock[] }[];
  maxLimitHeight: number;
  ladderNote: string;

  /** 11 次日观察重点 */
  tomorrowFocus: {
    indexEmotion: string[];
    mainline: string[];
    position: string[];
  };

  /** 13 竞价风向标 · 集合竞价里最强的那些(同花顺官方) */
  auctionBenchmark: RecapAuctionRow[];
  /** 14 龙虎榜 · 当日上榜的股票(同花顺官方) */
  dragonTiger: RecapDragonTigerRow[];
  /** 14 龙虎榜里的游资席位(同花顺官方) */
  hotMoneySeats: RecapSeatRow[];

  /** 12 大V观点 · 收盘后每 3 小时增量刷新 */
  kolInsights?: RecapKolInsight[];
  /** 大V观点的最后更新时间（初次生成或刷新都会更新，用于展示） */
  kolUpdatedAt?: string | null;
  /** 上次「增量刷新」的时间。守卫只看这个 —— 初次生成不算刷新，
   *  否则收评后第一个刷新点会被"距上次不足 3 小时"挡掉，
   *  而那恰恰是讨论最集中的时段。 */
  kolRefreshedAt?: string | null;
  /** 已纳入材料的最新一条消息时间，作为增量刷新的游标 */
  materialCursor?: string | null;

  /** 参与叙述的群讨论条数 */
  messageCount: number;
  asOf: string;
  /** 数据口径说明 */
  dataNote: string;
  disclaimer: string;
}
