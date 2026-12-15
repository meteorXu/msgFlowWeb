import { cachedJson } from "@/lib/cache";
import type { Prisma, PrismaClient } from "@prisma/client";
import { channelScopeWhere, getVisibleChannelIds } from "@/lib/subscription-scope";
import { excludeNewsRelation } from "@/lib/channel-category";
import { prisma } from "@/lib/db";
import {
  contentFingerprint,
} from "@/lib/window-messages";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import {
  readOverrides,
  resolveFinalSignalAction,
  type OverrideKind,
} from "@/lib/signal-overrides";
import { isPlanAction } from "@/lib/trading-signal";
import {
  readSignalLedger,
  resolveReadySignalLedgerVersion,
  type ReadySignalLedgerVersion,
} from "@/lib/signal-ledger-read";
import {
  buildSignalLedgerCacheKey,
  cropMovedMessagesForRole,
  resolveSignalLedgerCacheIdentity,
} from "@/lib/signal-ledger-cache";
import {
  beijingDateLabel,
  planWindow,
  planWindowForTradingDate,
} from "@/lib/session-window";
import { beijingCloseUtcFor } from "@/lib/trading-calendar";

/**
 * 盘前计划 / 复盘的消息。
 *
 * 这两类消息说的是「还没发生的事」和「回头看」，
 * 和盘中已经成交的买卖必须分开 —— 页面按 channel 分组原样展示，
 * 不做任何改写，读者要看到的就是群里的原话。
 */

export interface PlanMessage {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  /** 原封不动的正文 */
  content: string;
  createdAt: string;
  kind: "plan" | "review";
  /** 命中的标记词，用来告诉读者「为什么算计划」 */
  matched: string[];
  /** 管理员的人工改判（没有就是规则判的） */
  override?: OverrideKind;
  hasImage: boolean;
}

export interface PlanChannelGroup {
  channelId: string;
  name: string;
  icon: string | null;
  messages: PlanMessage[];
}

/**
 * 被人工改判移出盘前计划页的消息（只对管理员返回）。
 *
 * 管理员把一条判成噪音/买卖之后，它就不在盘前计划这一页了 ——
 * 但他还得能把它改回去，所以这份名单单独给他看。
 */
export interface MovedPlanMessage {
  id: string;
  channelId: string;
  channelName: string;
  content: string;
  createdAt: string;
  /** 命中的标记词 */
  matched: string[];
  /** 人工改判成了什么 */
  override: OverrideKind;
}

/** 计划窗口里取出来的一条消息。 */
interface PlanWindowRow {
  id: string;
  content: string;
  createdAt: Date;
  images: string | null;
  channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
  imagesList: { ocrText: string | null }[];
}

export interface PlanMessageResult {
  windowStart: string;
  windowEnd: string;
  groups: PlanChannelGroup[];
  total: number;
  planCount: number;
  reviewCount: number;
  /** 被人工改判移出本页的消息（只有管理员拿得到） */
  movedMessages?: MovedPlanMessage[];
  /** 账本读取是否覆盖全部活跃频道；归档门禁必须依赖它，而不是靠结果是否为空。 */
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
}

/** 单次最多取多少条候选消息（按时间倒序）。 */
/**
 * 一个窗口里最多取多少条消息。
 *
 * 以前是 2000 + 一条 `take` —— 取的是**最新**那 2000 条，
 * 窗口一大，早盘发的那截就被挤掉了。
 * 现在按窗口实际条数分页取全（见 fetchWindowMessages），这个数只是天花板。
 */
const MAX_CANDIDATES = 12000;
/** 每个频道最多保留多少条，避免一个话痨频道刷屏。 */
/**
 * 页面上每个频道最多留多少条。
 *
 * 页面要的是「当下在动的」；汇总要覆盖整个时段（当天早些时候的也要进汇总），
 * 所以它会调高这个上限。
 */
/**
 * 每个频道最多保留多少条。
 *
 * 以前是 12，超出的被静默丢掉。页面按频道折叠展示，不怕长 ——
 * 真要防刷屏用均匀抽样，不砍前 N 条。
 */
const MAX_PER_CHANNEL = 30;
/**
 * 汇总用的每频道上限：**不限**。
 *
 * 汇总是按频道做的，一个频道一天的盘前计划本来就有限，
 * 不该在这里截断 —— 截断了就只剩最后发布的那几条。
 */
export const DIGEST_PER_CHANNEL_LIMIT = 100000;
/** 汇总用的总条数上限（防一次拉爆）。 */
export const DIGEST_MAX_CANDIDATES = 5000;

/**
 * 取盘前计划消息。
 *
 * @param userId 传 null 表示不限范围 —— 后台的 LLM 汇总用这个
 *                （汇总是市场层面的，不按订阅切）；用户页面传自己的 id，
 *                只看得到自己订阅的频道。
 */
export async function getPlanMessages(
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
): Promise<PlanMessageResult> {
  // 这个页面每次打开都要扫上千条消息 —— 缓存键带上「最新一条消息的时间」，
  // ingest 一落库键就变了，缓存立刻失效。安静时键不变，缓存继续复用。
  // 改判一落库，缓存键也得变 —— 否则管理员改完看到的还是旧分类
  const scope = userId ? { userId, isVip } : null;
  const limit = opts.perChannelLimit ?? MAX_PER_CHANNEL;
  const maxCandidates = opts.maxCandidates ?? MAX_CANDIDATES;
  const isAdmin = opts.isAdmin === true;
  const { start, end } = await planWindow(now);
  const channelIds = opts.channelIds !== undefined
    ? opts.channelIds
    : scope
      ? await getVisibleChannelIds(scope.userId, scope.isVip)
      : null;
  const { identity, readyVersion } = await resolveSignalLedgerCacheIdentity({
    channelIds,
    start,
    end,
    actions: ["plan", "review"],
    perChannelLimit: limit,
    maxCandidates,
    isToday: true,
  });
  const base = await cachedJson(
    buildSignalLedgerCacheKey("plans", identity),
    300,
    () => loadPlanMessagesInWindow(
      start,
      end,
      channelIds,
      limit,
      maxCandidates,
      readyVersion,
    ),
  );
  return {
    ...base,
    movedMessages: cropMovedMessagesForRole(base.movedMessages, isAdmin),
  };
}

/** 某个交易日的盘前计划（归档和历史回溯用）。 */
export async function getPlanMessagesForTradingDate(
  tradingDate: string,
  opts: { includeCoverage?: boolean } = {},
): Promise<PlanMessageResult> {
  const { start, end } = await planWindowForTradingDate(tradingDate);
  const load = (
    readyVersion: ReadySignalLedgerVersion,
    db: PrismaClient | Prisma.TransactionClient = prisma,
  ) =>
    loadPlanMessagesInWindow(
      start,
      end,
      null,
      MAX_PER_CHANNEL,
      MAX_CANDIDATES,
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
  }, { isolationLevel: "RepeatableRead" });
}

/**
 * 这一场盘前计划的材料窗口，到**这一场收盘**为止。
 *
 * 盘前计划从上一场收盘开始发，到开盘前为止 ——
 * 但偶尔有发得晚的（09:14 发的「昨晚思路」，内容还是这一场的计划）。
 * 管理员把它改判成计划之后，它就该在这一页里。
 *
 * 窗口延到收盘：这样 09:14 那种收得进来，
 * 而 11-16 23:07 那条（属于 11-17 那一场）不会跑到今天来。
 */
export function planSessionWindowEnd(sessionEnd: Date): Date {
  const close = beijingCloseUtcFor(beijingDateLabel(sessionEnd));
  if (close && close.getTime() > sessionEnd.getTime()) return close;
  return sessionEnd;
}

/**
 * 人工改判成「盘前计划/复盘」、且落在这一场窗口里的消息。
 *
 * 归档是某一时刻的快照，而改判可能发生在快照之后 ——
 * 所以回看历史时也得把这些消息补回去（它们属于那一场）。
 */
export async function loadOverriddenPlanMessages(
  windowStart: Date,
  windowEnd: Date,
  channelIds: string[] | null,
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<
  Array<{
    id: string;
    content: string;
    createdAt: Date;
    images: string | null;
    channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
    imagesList: { ocrText: string | null }[];
  }>
> {
  const manualIds = (
    await db.signalOverride.findMany({
      where: { kind: { in: ["plan", "review"] } },
      select: { messageId: true },
    })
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
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
    },
  });
}

async function loadPlanMessagesInWindow(
  start: Date,
  end: Date,
  channelIds: string[] | null,
  perChannelLimit: number,
  maxCandidates: number,
  readyVersion: ReadySignalLedgerVersion,
  includeCoverage = false,
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<PlanMessageResult> {

  const ledger = await readSignalLedger({
    start,
    end,
    channelIds,
    actions: ["plan", "review"],
    readyVersion,
    includeCoverage,
    db,
  });
  type PlanReadRow = PlanWindowRow & {
    action: "plan" | "review" | null;
    matched: string[];
  };
  const rows: PlanReadRow[] = ledger.rows.map((row) => ({
    id: row.id,
    content: row.content,
    createdAt: row.messageAt,
    images: row.images,
    channel: {
      id: row.channelId,
      name: row.channelName,
      kolNickname: null,
      icon: row.channelIcon,
    },
    imagesList: row.ocrTexts.map((ocrText) => ({ ocrText })),
    action: row.action === "plan" || row.action === "review" ? row.action : null,
    matched: row.matched,
  }));

  // 人工改判成「盘前计划/复盘」的消息，一也要回到这一页。
  //
  // 但要按**它属于哪一场**来分：
  //   - 09:14 发的「11.18 周三 晚间思路」—— 属于当天这一场（窗口到开盘就截断了）
  //   - 11-16 23:07 发的计划 —— 属于 11-17 那一场，不该跑到今天来
  // 窗口延到「这一场收盘」就分得开了。
  const overridden = await loadOverriddenPlanMessages(
    start,
    planSessionWindowEnd(end),
    channelIds,
    db,
  );
  const windowIds = new Set(rows.map((row) => row.id));
  rows.push(...overridden
    .filter((row) => !windowIds.has(row.id))
    .map((row): PlanReadRow => ({ ...row, action: null, matched: [] })));

  const overrides = await readOverrides(rows.map((row) => row.id), db);

  const groups = new Map<string, PlanChannelGroup>();
  const moved: MovedPlanMessage[] = [];
  let planCount = 0;
  let reviewCount = 0;

  /**
   * 已经入账的内容指纹（**按频道分开**）——
   * 不同频道发同一条内容是常事，那是各自的内容。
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

    // 参考时间用消息自己的发送时间 —— 「11.10 策略」里的日期
    // 是不是即将到来的交易日，要相对这条消息发出的时候算。
    const signal = row.action
      ? { action: row.action, matched: row.matched }
      : null;

    // 管理员的人工改判优先于规则：
    //   标成噪音/买卖的 → 这条不属于盘前计划
    //   标成计划/复盘的 → 规则没抓到也算
    const override = overrides.get(row.id);
    const action = resolveFinalSignalAction(signal?.action, override);
    // 除了最终动作是计划/复盘的，其余类别都移出这一页
    if (override && action !== "plan" && action !== "review") {
      // 被改判移出这一页了 —— 管理员要能改回去，单独给他一份名单
      // （页面只对管理员显示这份名单）
      moved.push({
        id: row.id,
        channelId: row.channel.id,
        channelName: row.channel.name,
        content,
        createdAt: row.createdAt.toISOString(),
        matched: signal?.matched ?? [],
        override,
      });
      continue;
    }
    if (!action || !isPlanAction(action)) continue;

    const kind = action === "review" ? "review" : "plan";
    if (kind === "plan") planCount += 1;
    else reviewCount += 1;

    const group = groups.get(row.channel.id) ?? {
      channelId: row.channel.id,
      name: row.channel.name,
      icon: row.channel.icon,
      messages: [],
    };
    if (group.messages.length >= perChannelLimit) continue;
    group.messages.push({
      id: row.id,
      channelId: row.channel.id,
      channelName: row.channel.name,
      channelIcon: row.channel.icon,
      content,
      createdAt: row.createdAt.toISOString(),
      kind,
      matched: signal?.matched ?? [],
      override,
      hasImage: Boolean(row.images),
    });
    groups.set(row.channel.id, group);

  }

  const list = Array.from(groups.values()).sort((a, b) => {
    const lastA = a.messages[0]?.createdAt ?? "";
    const lastB = b.messages[0]?.createdAt ?? "";
    return lastB.localeCompare(lastA);
  });

  return {
    windowStart: start.toISOString(),
    windowEnd: end.toISOString(),
    groups: list,
    total: planCount + reviewCount,
    planCount,
    reviewCount,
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
