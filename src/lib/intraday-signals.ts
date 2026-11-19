import { cachedJson } from "@/lib/cache";
import { overrideVersionStamp, readOverrides } from "@/lib/signal-overrides";
import { channelScopeWhere, getVisibleChannelIds } from "@/lib/subscription-scope";
import { excludeNewsRelation } from "@/lib/channel-category";
import { prisma } from "@/lib/db";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { detectTradingSignals, isTradeAction } from "@/lib/trading-signal";
import {
  beijingDateLabel,
  intradayWindow,
  intradayWindowForTradingDate,
} from "@/lib/session-window";

/**
 * 盘中交易信号 —— 每个频道当天实际发生的买卖。
 *
 * 只收「已经成交」的动作（买入/卖出），和盘前计划分开：
 * 盘前计划说的是打算，盘中信号说的是做了。
 */

export interface IntradaySignal {
  id: string;
  channelId: string;
  content: string;
  createdAt: string;
  timeLabel: string;
  action: "buy" | "sell";
  matched: string[];
  /** 管理员的人工改判（没有就是规则判的） */
  override?: "plan" | "review" | "buy" | "sell" | "noise";
}

export interface IntradayChannel {
  channelId: string;
  name: string;
  icon: string | null;
  buys: IntradaySignal[];
  sells: IntradaySignal[];
  total: number;
}

/**
 * 被人工改判移出盘中交易页的消息（只对管理员返回）。
 *
 * 管理员把一条判成噪音/计划之后，它就不在盘中交易这一页了 ——
 * 但他还得能把它改回去，所以这份名单单独给他看。
 */
export interface MovedIntradaySignal {
  id: string;
  channelId: string;
  channelName: string;
  content: string;
  createdAt: string;
  timeLabel: string;
  /** 命中的标记词 */
  matched: string[];
  /** 人工改判成了什么 */
  override: "plan" | "review" | "buy" | "sell" | "noise";
}

export interface IntradayResult {
  date: string;
  windowStart: string;
  windowEnd: string;
  /** 是不是当天这一场（false 表示今天还没开盘，展示的是上一场） */
  isToday: boolean;
  channels: IntradayChannel[];
  totalSignals: number;
  buyCount: number;
  sellCount: number;
  /** 被人工改判移出本页的消息（只有管理员拿得到） */
  movedMessages?: MovedIntradaySignal[];
}

const MAX_CANDIDATES = 2000;
/**
 * 页面上每个频道最多留多少条。
 *
 * 页面要的是「当下在动的」—— 最新十几条就够看了。
 * 但**汇总**要覆盖整个时段（当天早些时候的信号也得进汇总），
 * 所以它会调高这个上限。
 */
const MAX_PER_CHANNEL = 12;
/**
 * 汇总用的每频道上限：**不限**。
 *
 * 汇总是按频道做的，一个频道一天的交易信号数量本来就有限，
 * 不存在上下文不够的问题 —— 不该在这里截断。
 * 截断了就会漏掉当天早些时候的信号，
 * 下一个整点的汇总就只剩最后一小时的内容。
 */
export const DIGEST_PER_CHANNEL_LIMIT = 100000;
/** 汇总用的总条数上限（防一次拉爆）。 */
export const DIGEST_MAX_CANDIDATES = 5000;

/** 时间标签：同一天只显示时分，跨天补上日期。 */
function signalTimeLabel(createdAt: Date, now: Date): string {
  const bj = new Date(createdAt.getTime() + 8 * 3600_000).toISOString();
  if (bj.slice(0, 10) === beijingDateLabel(now)) return bj.slice(11, 16);
  return `${bj.slice(5, 10).replace("-", "/")} ${bj.slice(11, 16)}`;
}

/**
 * 取盘中交易信号。
 *
 * @param userId 传 null 表示不限范围 —— 后台的 LLM 汇总用这个；
 *                用户页面传自己的 id，只看得到自己订阅的频道。
 */
export async function getIntradaySignals(
  userId: string | null,
  isVip = false,
  now = new Date(),
  opts: { perChannelLimit?: number; maxCandidates?: number } = {},
): Promise<IntradayResult> {
  // 盘中信号要快，所以缓存不能按固定时长算 ——
  // 缓存键带上「最新一条消息的时间」，ingest 一落库键就变了，缓存立刻失效，
  // 页面下一个轮询周期就能看到。行情安静时键不变，缓存继续复用。
  const latest = await prisma.message.findFirst({
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  const stamp = latest?.createdAt.getTime() ?? 0;
  const bucket = Math.floor(stamp / 15_000);
  // 改判一落库，缓存键也得变 —— 否则管理员改完看到的还是旧分类
  const version = await overrideVersionStamp();
  const scope = userId ? { userId, isVip } : null;
  const limit = opts.perChannelLimit ?? MAX_PER_CHANNEL;
  const maxCandidates = opts.maxCandidates ?? MAX_CANDIDATES;
  const cacheKey = scope
    ? `intraday:signals:${scope.userId}:${bucket}:${version}:${limit}:${maxCandidates}`
    : `intraday:signals:all:${bucket}:${version}:${limit}:${maxCandidates}`;
  return cachedJson(
    cacheKey,
    300,
    () => loadIntradaySignals(now, scope, limit, maxCandidates),
  );
}

/** 某个交易日的盘中信号（归档和历史回溯用）。 */
export async function getIntradaySignalsForTradingDate(
  tradingDate: string,
): Promise<IntradayResult> {
  const window = intradayWindowForTradingDate(tradingDate);
  return loadIntradaySignalsInWindow(
    window.start,
    window.end,
    tradingDate,
    null,
    MAX_PER_CHANNEL,
    MAX_CANDIDATES,
  );
}

async function loadIntradaySignals(
  now: Date,
  scope: { userId: string; isVip: boolean } | null,
  perChannelLimit: number,
  maxCandidates: number,
): Promise<IntradayResult> {
  const window = await intradayWindow(now);
  return loadIntradaySignalsInWindow(
    window.start,
    window.end,
    beijingDateLabel(window.end),
    scope,
    perChannelLimit,
    maxCandidates,
  );
}

async function loadIntradaySignalsInWindow(
  start: Date,
  end: Date,
  dateLabel: string,
  scope: { userId: string; isVip: boolean } | null,
  perChannelLimit: number,
  maxCandidates: number,
): Promise<IntradayResult> {
  const channelIds = scope ? await getVisibleChannelIds(scope.userId, scope.isVip) : null;

  const select = {
    id: true,
    content: true,
    createdAt: true,
    channel: { select: { id: true, name: true, icon: true } },
    imagesList: {
      where: { ocrStatus: "success" },
      select: { ocrText: true },
    },
  } as const;

  const rows = await prisma.message.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      // 7×24 快讯是纯新闻推送频道，不参与 KOL 口径的统计
      channel: { isActive: true, isListed: true, ...excludeNewsRelation },
      // 用户页面只看自己订阅的频道（管理员不限范围）
      ...channelScopeWhere(channelIds),
    },
    orderBy: { createdAt: "desc" },
    take: maxCandidates,
    select,
  });

  /**
   * 人工改判成「买入/卖出」的消息，一也要回到这一页。
   *
   * 但要按**它属于哪一场**来分：窗口是「今天 09:00 → 现在」，
   * 昨天收盘后发的那条买卖消息属于昨天那一场，不该出现在今天 ——
   * 回看昨天那一场时它才会出现。
   */
  const manualTradeIds = (
    await prisma.signalOverride.findMany({
      where: { kind: { in: ["buy", "sell"] } },
      select: { messageId: true },
    })
  ).map((row) => row.messageId);
  const windowIds = new Set(rows.map((row) => row.id));
  const outsideIds = manualTradeIds.filter((id) => !windowIds.has(id));
  if (outsideIds.length > 0) {
    const outsideRows = await prisma.message.findMany({
      where: {
        id: { in: outsideIds },
        // 属于这一场的时间范围
        createdAt: { gte: start, lte: end },
        channel: { isActive: true, isListed: true, ...excludeNewsRelation },
        ...channelScopeWhere(channelIds),
      },
      select,
    });
    rows.push(...outsideRows);
  }

  const overrides = await readOverrides(rows.map((row) => row.id));

  const channels = new Map<string, IntradayChannel>();
  const moved: MovedIntradaySignal[] = [];
  let buyCount = 0;
  let sellCount = 0;

  for (const row of rows) {
    const content = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText),
    );
    if (!content.trim()) continue;

    const signal = detectTradingSignals(content, { reference: row.createdAt });

    // 管理员的人工改判优先于规则
    const override = overrides.get(row.id);
    if (override === "noise" || override === "plan" || override === "review") {
      // 被改判移出这一页了 —— 管理员要能改回去，单独给他一份名单
      // （页面只对管理员显示这份名单）
      moved.push({
        id: row.id,
        channelId: row.channel.id,
        channelName: row.channel.name,
        content,
        createdAt: row.createdAt.toISOString(),
        timeLabel: signalTimeLabel(row.createdAt, end),
        matched: signal?.matched ?? [],
        override,
      });
      continue;
    }
    const action = override ?? signal?.action ?? null;
    if (action !== "buy" && action !== "sell") continue;

    if (action === "buy") buyCount += 1;
    else sellCount += 1;

    const channel = channels.get(row.channel.id) ?? {
      channelId: row.channel.id,
      name: row.channel.name,
      icon: row.channel.icon,
      buys: [],
      sells: [],
      total: 0,
    };
    if (channel.buys.length + channel.sells.length >= perChannelLimit) continue;

    const item: IntradaySignal = {
      id: row.id,
      channelId: row.channel.id,
      content,
      createdAt: row.createdAt.toISOString(),
      timeLabel: signalTimeLabel(row.createdAt, end),
      action,
      matched: signal?.matched ?? [],
      override,
    };
    channel.total += 1;
    if (action === "buy") channel.buys.push(item);
    else channel.sells.push(item);
    channels.set(row.channel.id, channel);
  }

  const list = Array.from(channels.values()).sort((a, b) => b.total - a.total);

  return {
    date: dateLabel,
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    isToday: dateLabel === beijingDateLabel(new Date()),
    channels: list,
    totalSignals: buyCount + sellCount,
    buyCount,
    sellCount,
    movedMessages: moved.length > 0 ? moved : undefined,
  };
}
