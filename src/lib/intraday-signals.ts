import { cachedJson } from "@/lib/cache";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  readOverrides,
  resolveFinalSignalAction,
  type OverrideKind,
} from "@/lib/signal-overrides";
import { channelScopeWhere, getVisibleChannelIds } from "@/lib/subscription-scope";
import { excludeNewsRelation } from "@/lib/channel-category";
import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";
import { contentFingerprint } from "@/lib/window-messages";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import {
  buildSignalLedgerCacheKey,
  cropMovedMessagesForRole,
  resolveSignalLedgerCacheIdentity,
} from "@/lib/signal-ledger-cache";
import {
  readSignalLedger,
  resolveReadySignalLedgerVersion,
  type ReadySignalLedgerVersion,
} from "@/lib/signal-ledger-read";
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
  override?: OverrideKind;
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
  /** 人工改判成了什么；没有改判、只是规则判成计划/复盘的就没有 */
  override?: OverrideKind;
  /** 规则把它判成了什么（没被改判时用） */
  kind?: "plan" | "review";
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
  /** 账本读取是否覆盖全部活跃频道；归档门禁必须依赖它，而不是靠 signals 是否为空。 */
  ledgerComplete?: boolean;
  ledgerReady?: boolean;
  ledgerRuleVersion?: string;
  ledgerActiveChannelCount?: number;
  ledgerCompletedChannelCount?: number;
  ledgerCoverageChecked?: boolean;
  ledgerSourceCount?: number | null;
  ledgerClassifiedCount?: number | null;
  ledgerPendingTaskCount?: number | null;
  ledgerFailedTaskCount?: number | null;
  /**
   * How far behind the classification of the live window is.
   *
   * The window can be complete (the rule version covers every channel) and
   * still be an hour old: on 2026-12-16 the cron was dead from 12:57 and
   * the page kept serving the morning of the day without a word. The oldest
   * task that is still waiting is the honest measure of that.
   */
  pendingTaskCount?: number | null;
  oldestPendingTaskAt?: string | null;
}

/**
 * 一个窗口里最多取多少条消息。
 *
 * 以前是 2000，而且是一条 `take` —— 取的是**最新**那 2000 条。
 * 窗口一大，早盘那一截就被挤掉了（2026-11-19 审计：盘中窗 3157 条
 * 只取到最新 2000 条，丢了 09:00:40–10:42:45 这整段，其中买卖 130 条）。
 *
 * 现在改成**按窗口实际条数分页取全**（见 fetchWindowMessages），
 * 这个数只是兜底的天花板。
 */
const MAX_CANDIDATES = 12000;
/** A window assembly slower than this is worth a log line. */
export const INTRADAY_SLOW_WINDOW_MS = 200;
/**
 * 页面上每个频道最多留多少条。
 *
 * 页面要的是「当下在动的」—— 最新十几条就够看了。
 * 但**汇总**要覆盖整个时段（当天早些时候的信号也得进汇总），
 * 所以它会调高这个上限。
 */
/**
 * 每个频道最多保留多少条信号。
 *
 * 以前是 12，同频道超出的被静默丢掉（扶摇直上九千点 18 条只剩 12 条）。
 * 现在放宽到 30 —— 页面按频道折叠展示，不怕长；
 * 真要防刷屏，用均匀抽样而不是砍前 N 条。
 */
const MAX_PER_CHANNEL = 30;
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
/**
 * How much of the live window is still waiting to be classified.
 *
 * The tasks are queued by the ingest, so a task that is still waiting says
 * that a message of the window is not in the ledger yet. The oldest one says
 * for how long the pipeline has not moved.
 */
async function readPendingClassificationTasks(): Promise<{
  pendingTaskCount: number | null;
  oldestPendingTaskAt: Date | null;
}> {
  const rows = await prisma.$queryRaw<Array<{ count: bigint; oldest: Date | null }>>`
    SELECT COUNT(*)::bigint AS count, MIN("createdAt") AS oldest
    FROM "SignalClassificationTask"
    WHERE status IN ('pending', 'processing')
  `;
  const row = rows[0];
  return {
    pendingTaskCount: row ? Number(row.count) : null,
    oldestPendingTaskAt: row?.oldest ?? null,
  };
}

/**
 * How far behind the classification of the live window is.
 *
 * The oldest task that is still waiting says for how long the pipeline has
 * not moved. Ten minutes is the line: the drain runs every two minutes, so
 * a task that waits longer than that is a backlog, not the normal churn.
 */
export function classificationBacklog(
  result: {
    isToday?: boolean;
    oldestPendingTaskAt?: string | null;
    pendingTaskCount?: number | null;
  },
  now: Date = new Date(),
): { minutes: number; count: number } | null {
  if (!result.isToday) return null;
  const oldest = result.oldestPendingTaskAt ? new Date(result.oldestPendingTaskAt) : null;
  if (!oldest || Number.isNaN(oldest.getTime())) return null;
  const minutes = Math.floor((now.getTime() - oldest.getTime()) / 60000);
  if (minutes < 10) return null;
  return { minutes, count: result.pendingTaskCount ?? 0 };
}

export async function getIntradaySignals(
  userId: string | null,
  isVip = false,
  now = new Date(),
  opts: {
    perChannelLimit?: number;
    maxCandidates?: number;
    isAdmin?: boolean;
    /** The caller already resolved the visible channels; do not query again. */
    channelIds?: string[] | null;
  } = {},
): Promise<IntradayResult> {
  // 盘中信号要快，所以缓存不能按固定时长算 ——
  // 缓存键带上「最新一条消息的时间」，ingest 一落库键就变了，缓存立刻失效，
  // 页面下一个轮询周期就能看到。行情安静时键不变，缓存继续复用。
  // 改判一落库，缓存键也得变 —— 否则管理员改完看到的还是旧分类
  const scope = userId ? { userId, isVip } : null;
  const limit = opts.perChannelLimit ?? MAX_PER_CHANNEL;
  const maxCandidates = opts.maxCandidates ?? MAX_CANDIDATES;
  const isAdmin = opts.isAdmin === true;
  const window = await intradayWindow(now);
  // The route already resolved the visible channels for the archive check, so
  // resolving them a second time here was a duplicated subscription query on
  // every poll.
  const channelIds = opts.channelIds !== undefined
    ? opts.channelIds
    : scope
      ? await getVisibleChannelIds(scope.userId, scope.isVip)
      : null;
  const { identity, readyVersion } = await resolveSignalLedgerCacheIdentity({
    channelIds,
    start: window.start,
    end: window.end,
    actions: ["buy", "sell", "plan", "review"],
    perChannelLimit: limit,
    maxCandidates,
    isToday: true,
  });
  const base = await cachedJson(
    buildSignalLedgerCacheKey("intraday", identity),
    300,
    () => loadIntradaySignalsInWindow(
      window.start,
      window.end,
      beijingDateLabel(window.end),
      channelIds,
      limit,
      maxCandidates,
      readyVersion,
    ),
  );
  // The freshness is read outside the cache: the cache holds the window for
  // five minutes, and the point of this number is to say that the window is
  // not moving.
  const freshness = await readPendingClassificationTasks();
  return {
    ...base,
    movedMessages: cropMovedMessagesForRole(base.movedMessages, isAdmin),
    pendingTaskCount: freshness.pendingTaskCount,
    oldestPendingTaskAt: freshness.oldestPendingTaskAt?.toISOString() ?? null,
  };
}

/** 某个交易日的盘中信号（归档和历史回溯用）。 */
/**
 * Load the messages an administrator has re-classified inside a window.
 *
 * The archived session is a snapshot taken at the close. A verdict that was
 * changed afterwards still belongs to that session, so the archived review has
 * to know about it: a message judged as a trade has to show up, and a message
 * that stopped being a trade has to disappear.
 */
export async function loadOverriddenIntradayMessages(
  windowStart: Date,
  windowEnd: Date,
  channelIds: string[] | null,
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<Array<{
  id: string;
  content: string;
  createdAt: Date;
  images: string | null;
  channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
  imagesList: { ocrText: string | null }[];
}>> {
  const manualIds = (
    await db.signalOverride.findMany({ select: { messageId: true } })
  ).map((row) => row.messageId);
  if (manualIds.length === 0) return [];
  return db.message.findMany({
    where: {
      id: { in: manualIds },
      createdAt: { gte: windowStart, lte: windowEnd },
      channel: { isActive: true, isListed: true, ...excludeNewsRelation },
      ...channelScopeWhere(channelIds),
    },
    select: {
      id: true,
      content: true,
      createdAt: true,
      images: true,
      channel: { select: { id: true, name: true, kolNickname: true, icon: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });
}

export async function getIntradaySignalsForTradingDate(
  tradingDate: string,
  opts: {
    includeCoverage?: boolean;
    perChannelLimit?: number;
    maxCandidates?: number;
  } = {},
): Promise<IntradayResult> {
  const window = intradayWindowForTradingDate(tradingDate);
  const load = (
    readyVersion: ReadySignalLedgerVersion,
    db: PrismaClient | Prisma.TransactionClient = prisma,
  ) =>
    loadIntradaySignalsInWindow(
      window.start,
      window.end,
      tradingDate,
      null,
      opts.perChannelLimit ?? MAX_PER_CHANNEL,
      opts.maxCandidates ?? MAX_CANDIDATES,
      readyVersion,
      opts.includeCoverage === true,
      db,
    );
  if (!opts.includeCoverage) {
    return load(await resolveReadySignalLedgerVersion());
  }
  return prisma.$transaction(async (tx) => {
    const readyVersion = await resolveReadySignalLedgerVersion(tx);
    return load(readyVersion, tx);
  }, {
    isolationLevel: "RepeatableRead",
    // Prisma's default interactive transaction deadline is 5s and its default
    // pool wait is 2s. The window coverage query over a full trading session
    // needs more headroom than that, and a short deadline turned a slow read
    // into "Transaction already closed" instead of a slower answer.
    maxWait: 15_000,
    timeout: 60_000,
  });
}

export async function loadIntradaySignalsInWindow(
  start: Date,
  end: Date,
  dateLabel: string,
  channelIds: string[] | null,
  perChannelLimit: number,
  maxCandidates: number,
  readyVersion: ReadySignalLedgerVersion,
  includeCoverage = false,
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<IntradayResult> {
  const windowStartedAt = Date.now();
  const ledger = await readSignalLedger({
    start,
    end,
    channelIds,
    actions: ["buy", "sell", "plan", "review"],
    readyVersion,
    includeCoverage,
    db,
  });
  const ledgerMs = Date.now() - windowStartedAt;
  type IntradayWindowRow = {
    id: string;
    content: string;
    createdAt: Date;
    channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
    imagesList: { ocrText: string | null }[];
    action: "buy" | "sell" | "plan" | "review" | null;
    matched: string[];
  };
  const rows: IntradayWindowRow[] = ledger.rows.map((row) => ({
    id: row.id,
    content: row.content,
    createdAt: row.messageAt,
    channel: {
      id: row.channelId,
      name: row.channelName,
      kolNickname: null,
      icon: row.channelIcon,
    },
    imagesList: row.ocrTexts.map((ocrText) => ({ ocrText })),
    action: row.action,
    matched: row.matched,
  }));

  /**
   * 人工改判成「买入/卖出」的消息，一也要回到这一页。
   *
   * 但要按**它属于哪一场**来分：窗口是「今天 09:25 → 现在」，
   * 昨天收盘后发的那条买卖消息属于昨天那一场，不该出现在今天 ——
   * 回看昨天那一场时它才会出现。
   */
  const manualTradeIds = (
    await db.signalOverride.findMany({
      where: { kind: { in: ["buy", "sell"] } },
      select: { messageId: true },
    })
  ).map((row) => row.messageId);
  const windowIds = new Set(rows.map((row) => row.id));
  const outsideIds = manualTradeIds.filter((id) => !windowIds.has(id));
  if (outsideIds.length > 0) {
    const outsideRows = await db.message.findMany({
      where: {
        id: { in: outsideIds },
        // 属于这一场的时间范围
        createdAt: { gte: start, lte: end },
        channel: { isActive: true, isListed: true, ...excludeNewsRelation },
        ...channelScopeWhere(channelIds),
      },
      select: {
        id: true,
        content: true,
        createdAt: true,
        channel: { select: { id: true, name: true, kolNickname: true, icon: true } },
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    });
    rows.push(...outsideRows.map((row): IntradayWindowRow => ({
      ...row,
      action: null,
      matched: [],
    })));
  }

  const overrideStartedAt = Date.now();
  const overrides = await readOverrides(rows.map((row) => row.id), db);
  const overrideMs = Date.now() - overrideStartedAt;

  const channels = new Map<string, IntradayChannel>();
  const moved: MovedIntradaySignal[] = [];
  let buyCount = 0;
  let sellCount = 0;

  /**
   * 已经入账的内容指纹（**按频道分开**）。
   *
   * 重复的消息只留最早的一条 —— 但不同频道发同一条内容是常事
   * （转发/复述），那是两个频道各自的内容，不能全局去重。
   */
  const seenFingerprints = new Map<string, Set<string>>();

  for (const row of rows) {
    const content = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText),
    );
    if (!content.trim()) continue;

    // 重复消息只留最早的一条（相邻两秒发两次的那种）—— 按频道算
    const fingerprint = contentFingerprint(content);
    let seen = seenFingerprints.get(row.channel.id);
    if (!seen) {
      seen = new Set<string>();
      seenFingerprints.set(row.channel.id, seen);
    }
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);

    const signal = row.action
      ? { action: row.action, matched: row.matched }
      : null;

    // 管理员的人工改判优先于规则
    const override = overrides.get(row.id);
    const action = resolveFinalSignalAction(signal?.action, override);
    // 改判后的最终动作不是买卖时，这一页就不应该继续展示它。计划/
    // 复盘仍交给管理员可见的 moved 名单，其他类别直接离开本页。
    if (override && action !== "buy" && action !== "sell") {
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
    if (action !== "buy" && action !== "sell") {
      // 规则判成计划/复盘的，盘中页不显示买卖 ——
      // 但也不该悄悄丢掉：放进「计划 / 复盘」那一栏，用户自己能看到
      // （2026-11-19 审计：这类消息两页都看不到，像丢了）。
      //
      // 09:25-09:30 那五分钟的除外：盘前计划的窗口收到 09:30，
      // 那一段已经在盘前页上了，盘中页不重复展示（2026-11-20 复核）。
      if (action === "plan" || action === "review") {
        if (isBeforePlanWindowEnd(row.createdAt)) continue;
        moved.push({
          id: row.id,
          channelId: row.channel.id,
          channelName: row.channel.name,
          content,
          createdAt: row.createdAt.toISOString(),
          timeLabel: signalTimeLabel(row.createdAt, end),
          matched: signal?.matched ?? [],
          kind: action,
        });
      }
      continue;
    }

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

  // The page feels slow when a window is slow, so every stage of the window
  // assembly reports its own cost. Without this the ledger read and the
  // override merge are indistinguishable from each other.
  const totalMs = Date.now() - windowStartedAt;
  {
    logInfo("intraday", "intraday_window", {
      totalMs,
      ledgerMs,
      overrideMs,
      rows: rows.length,
      channels: list.length,
      buyCount,
      sellCount,
      date: dateLabel,
    });
  }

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
    ledgerComplete: ledger.complete,
    ledgerReady: ledger.version.ready,
    ledgerRuleVersion: ledger.version.ruleVersion,
    ledgerActiveChannelCount: ledger.activeChannelCount,
    ledgerCompletedChannelCount: ledger.completedChannelCount,
    ledgerCoverageChecked: ledger.coverageChecked,
    ledgerSourceCount: ledger.sourceCount,
    ledgerClassifiedCount: ledger.classifiedCount,
    ledgerPendingTaskCount: ledger.pendingTaskCount,
    ledgerFailedTaskCount: ledger.failedTaskCount,
  };
}

/**
 * 这条消息是不是在盘前计划窗口的末尾（09:30）之前。
 *
 * 盘前计划的窗口是「上一场收盘 → 09:30」，09:25-09:30 那一段的
 * 计划/复盘消息已经在盘前页上了，盘中页不重复展示（2026-11-20 复核）。
 */
function isBeforePlanWindowEnd(createdAt: Date): boolean {
  const bj = new Date(createdAt.getTime() + 8 * 3600_000);
  const minutes = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return minutes < 9 * 60 + 30;
}
