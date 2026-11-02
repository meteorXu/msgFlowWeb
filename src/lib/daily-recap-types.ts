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

  /** 参与叙述的群讨论条数 */
  messageCount: number;
  asOf: string;
  /** 数据口径说明 */
  dataNote: string;
  disclaimer: string;
}
