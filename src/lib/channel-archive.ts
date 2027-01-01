import { prisma } from "@/lib/db";
import { createHash } from "node:crypto";
import {
  assembleDigestFromRecords,
  computeIntradayDigestRecords,
  readChannelDigestSnapshot,
  refreshIntradayDigest,
  type ChannelDigest,
  type ChannelDigestRecord,
} from "@/lib/channel-digest";
import {
  detectMissingDigestChannels,
  recordIntradayDigestGaps,
  type IntradayDigestGapRecord,
} from "@/lib/channel-digest-gaps";
import {
  getIntradaySignalsForTradingDate,
  loadOverriddenIntradayMessages,
} from "@/lib/intraday-signals";
import {
  getPlanMessagesForTradingDate,
  loadOverriddenPlanMessages,
  planSessionWindowEnd,
} from "@/lib/plan-messages";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { readOverrides, type OverrideKind } from "@/lib/signal-overrides";
import { cropMovedMessagesForRole } from "@/lib/signal-ledger-cache";
import { CHANNEL_KEY_PREFIX, realtimeSnapshotKeysAfterArchive } from "@/lib/channel-digest-keys";
import { logInfo, logWarn } from "@/lib/server-log";
import {
  beijingDateLabel,
  intradayWindowForTradingDate,
  planWindowForTradingDate,
} from "@/lib/session-window";
import {
  fetchRecentTradingDays,
  isTradingDate,
  isValidDateLabel,
  isWeekendDate,
  lastClosedSessionUtc,
} from "@/lib/trading-calendar";
import type {
  IntradayChannel,
  IntradayResult,
  IntradaySignal,
  MovedIntradaySignal,
} from "@/lib/intraday-signals";
import type { PlanMessageResult } from "@/lib/plan-messages";

/**
 * 交易区间的证据归档。
 *
 * 归档时点：**盘中交易以 09:25 为起点；盘前计划归档由 09:40 那一轮 cron 触发**。
 *   - 盘前计划 / 复盘：取「上一场收盘 → 09:30」这一段里标记为复盘或盘前计划的消息，
 *     归档到**即将开盘的那一天**名下（这些消息是为这一场准备的）。
 *   - 盘中交易信号：取刚结束那一场的时段信号（上一场 09:25-15:00），
 *     归档到**刚结束的那一天**名下。
 *
 * 为什么单独存一份，而不是事后按时间窗反查 Message：
 *   1. 窗口跨不跨周末、跨不跨节假日，按「上一场收盘」反查很容易算错；
 *   2. 当时命中了哪些标记词、判成了什么类别，是那一刻的结论 ——
 *      词表会变，事后重算得到的结论可能和当时不一样。
 */

export type ArchiveKind = "plan" | "intraday";

/**
 * An archive is an immutable historical statement. A zero-signal session is
 * valid only when the ledger actually covered every active channel; otherwise
 * an incomplete backfill would be frozen as "nothing happened".
 */
type ArchiveLedgerSnapshot = Pick<
  PlanMessageResult | IntradayResult,
  | "ledgerComplete"
  | "ledgerReady"
  | "ledgerActiveChannelCount"
  | "ledgerCompletedChannelCount"
  | "ledgerCoverageChecked"
  | "ledgerSourceCount"
  | "ledgerClassifiedCount"
  | "ledgerPendingTaskCount"
  | "ledgerFailedTaskCount"
>;

export function isArchiveLedgerTrustworthy(
  result: ArchiveLedgerSnapshot,
): boolean {
  const active = result.ledgerActiveChannelCount ?? 0;
  const completed = result.ledgerCompletedChannelCount ?? 0;
  const source = result.ledgerSourceCount;
  const classified = result.ledgerClassifiedCount;
  return result.ledgerComplete === true
    && result.ledgerReady === true
    && result.ledgerCoverageChecked === true
    && active > 0
    && completed >= active
    && result.ledgerPendingTaskCount === 0
    && result.ledgerFailedTaskCount === 0
    && source !== null
    && classified !== null
    && source !== undefined
    && classified !== undefined
    && classified >= source;
}

function archiveLedgerLogFields(result: PlanMessageResult | IntradayResult) {
  return {
    ledgerComplete: result.ledgerComplete ?? false,
    ledgerReady: result.ledgerReady ?? false,
    ledgerRuleVersion: result.ledgerRuleVersion ?? null,
    activeChannelCount: result.ledgerActiveChannelCount ?? 0,
    completedChannelCount: result.ledgerCompletedChannelCount ?? 0,
    coverageChecked: result.ledgerCoverageChecked ?? false,
    sourceCount: result.ledgerSourceCount ?? null,
    classifiedCount: result.ledgerClassifiedCount ?? null,
    pendingTaskCount: result.ledgerPendingTaskCount ?? null,
    failedTaskCount: result.ledgerFailedTaskCount ?? null,
  };
}

function archiveLedgerStateFingerprint(result: PlanMessageResult | IntradayResult): string {
  return createHash("sha256")
    .update(JSON.stringify({ meta: archiveLedgerLogFields(result), rows: result }))
    .digest("hex");
}

export interface ArchivedSession {
  tradingDate: string;
  kind: ArchiveKind;
  payload: string;
  createdAt: string;
}

async function upsertArchive(
  kind: ArchiveKind,
  tradingDate: string,
  payload: unknown,
): Promise<void> {
  await prisma.channelSessionArchive.upsert({
    where: { tradingDate_kind: { tradingDate, kind } },
    update: { payload: JSON.stringify(payload) },
    create: {
      tradingDate,
      kind,
      payload: JSON.stringify(payload),
    },
  });
}

/**
 * 归档「即将开盘那一天」的盘前计划。
 *
 * 窗口是「上一场收盘 → 今天 09:30」—— 收盘后到开盘前各群发的
 * 「明天怎么打算」，都属于这一场。
 *
 * 由 cron 在每个交易日 09:40 调用（09:30 的盘前汇总完成后再落库）。
 */
export async function archivePlanSession(now = new Date()): Promise<{
  tradingDate: string;
  count: number;
} | null> {
  const tradingDate = beijingDateLabel(now);
  const tradingDays = await fetchRecentTradingDays();
  if (!tradingDays.includes(tradingDate)) {
    logInfo("channel_archive", "archive_skipped_calendar_unavailable", {
      kind: "plan",
      tradingDate,
      reason: tradingDays.length === 0 ? "calendar_unavailable" : "not_trading_day",
    });
    return null;
  }
  const plan = await getPlanMessagesForTradingDate(tradingDate, { includeCoverage: true });
  if (!isArchiveLedgerTrustworthy(plan)) {
    logWarn("channel_archive", "archive_skipped_incomplete_ledger", {
      kind: "plan",
      tradingDate,
      ...archiveLedgerLogFields(plan),
      signals: plan.total,
    });
    return null;
  }
  // 汇总一起归档 —— 盘前计划的汇总是这一场的结论，
  // 收盘后页面就切到下一场了，这一份得留在历史里。
  const digest = await readChannelDigestSnapshot("plan", tradingDate);
  const finalPlan = await getPlanMessagesForTradingDate(tradingDate, { includeCoverage: true });
  const planFingerprint = archiveLedgerStateFingerprint(plan);
  const finalPlanFingerprint = archiveLedgerStateFingerprint(finalPlan);
  if (!isArchiveLedgerTrustworthy(finalPlan) || planFingerprint !== finalPlanFingerprint) {
    logWarn("channel_archive", "archive_skipped_ledger_changed_during_digest", {
      kind: "plan",
      tradingDate,
      before: archiveLedgerLogFields(plan),
      after: archiveLedgerLogFields(finalPlan),
      fingerprintChanged: planFingerprint !== finalPlanFingerprint,
    });
    return null;
  }
  await upsertArchive("plan", tradingDate, { ...finalPlan, digest });
  return { tradingDate, count: finalPlan.total };
}

/**
 * 归档路径里两个汇总 pass 的时间预算（#140）。
 *
 * channel-archive 路由的 maxDuration 是 300 秒，而且归档前后还要各读一次账本。
 * 归档里**顺序**跑两个 pass：15:05 的强制盘中汇总（主批次 + 补问），然后才是
 * 缺口补跑（主批次 + 补问）。两个 pass 的最坏时长必须相加 < 290 秒，否则整个请求
 * 会被 maxDuration 掐掉。所以这里给每个 pass 一个**总预算**（主批次 + 补问），
 * 而不是只给主批次：
 *   - 强制盘中汇总：主批次 110 秒 + 补问 50 秒 = 160 秒；
 *   - 缺口补跑：主批次 70 秒 + 补问 40 秒 = 110 秒；
 *   - 合计 270 秒 < 290 秒。
 * 补跑只跑缺的频道，正常情况下远用不满。
 */
export const ARCHIVE_FORCE_DIGEST_BUDGET_MS = 110_000;
export const ARCHIVE_FORCE_DIGEST_FOLLOWUP_MS = 50_000;
export const ARCHIVE_DIGEST_RETRY_BUDGET_MS = 70_000;
export const ARCHIVE_DIGEST_RETRY_FOLLOWUP_MS = 40_000;

/** 归档里的每频道汇总快照（读路径和写路径共用一个形状）。 */
type IntradayDigestSnapshot = {
  updatedAt: string;
  headline: string | null;
  channels: Record<string, ChannelDigestRecord>;
};

/**
 * 收盘归档的覆盖率校验（#136）：
 * 「当日有买卖候选的频道是否都有汇总记录」。
 *
 * 缺的那些自动补跑一次（只跑缺的频道，不重算整场）；补跑后仍然没有汇总的，
 * 由调用方落成可查状态（recordIntradayDigestGaps），管理端能看到「哪些频道当日无汇总」。
 *
 * 只补汇总，不碰任何模拟盘判定：decidePaperEligibility 的语义没有变化，
 * 补回来的 confirmed 仍然走既有的归档读取路径。
 */
export async function ensureIntradayDigestCoverage(params: {
  tradingDate: string;
  intraday: IntradayResult;
  digest: IntradayDigestSnapshot | null;
}): Promise<{ digest: IntradayDigestSnapshot | null; gap: IntradayDigestGapRecord }> {
  const candidates = params.intraday.channels
    .filter((channel) => channel.buys.length + channel.sells.length > 0)
    .map((channel) => ({
      channelId: channel.channelId,
      channel: channel.name,
      count: channel.buys.length + channel.sells.length,
    }));

  let digest = params.digest;
  const before = detectMissingDigestChannels({
    candidates,
    digestRecords: digest ? Object.values(digest.channels) : [],
  });

  let retried = false;
  if (before.length > 0) {
    retried = true;
    const computed = await computeIntradayDigestRecords(params.tradingDate, {
      channelIds: before.map((channel) => channel.channelId),
      deadlineMs: ARCHIVE_DIGEST_RETRY_BUDGET_MS,
      followupExtraMs: ARCHIVE_DIGEST_RETRY_FOLLOWUP_MS,
      // 第二轮仲裁（#155）不额外加时间：两个 pass 的预算已经贴着路由 maxDuration 排过
      // （110+50 / 70+40 = 270 秒 < 290 秒），第二轮只在补问预算的剩余时间里跑。
      arbitrationExtraMs: 0,
    }).catch(() => null);
    if (computed && computed.records.length > 0) {
      const channels: Record<string, ChannelDigestRecord> = { ...(digest?.channels ?? {}) };
      for (const record of computed.records) channels[record.channel] = record;
      digest = {
        updatedAt: new Date().toISOString(),
        headline: digest?.headline ?? computed.headline ?? null,
        channels,
      };
    }
  }

  const after = detectMissingDigestChannels({
    candidates,
    digestRecords: digest ? Object.values(digest.channels) : [],
  });
  const gap: IntradayDigestGapRecord = {
    tradingDate: params.tradingDate,
    checkedAt: new Date().toISOString(),
    retried,
    recovered: before.length - after.length,
    missing: after,
  };
  if (after.length > 0) {
    logWarn("channel_archive", "intraday_digest_gap", {
      tradingDate: params.tradingDate,
      retried,
      missing: after,
    });
  } else {
    logInfo("channel_archive", "intraday_digest_coverage_ok", {
      tradingDate: params.tradingDate,
      retried,
      recovered: gap.recovered,
    });
  }
  return { digest, gap };
}

/**
 * 归档「刚结束那一场」的盘中交易。
 *
 * 由 cron 在每个交易日 15:05 调用 —— 收盘后马上落库，
 * 这样当天的盘中明细当天就能回看，不用等到第二天早上。
 */
export type ArchiveTradingDateDecision =
  | { ok: true; tradingDate: string }
  | {
      ok: false;
      reason: "not_a_date_label" | "in_the_future" | "not_yet_closed" | "not_a_trading_day";
    };

/**
 * Decide whether an explicit trading date may be (re)archived.
 *
 * The scheduled path always archives the last closed session. A backfill may
 * only target a session that already ended: a date in the future has no
 * evidence yet, and the current date is still being written to, so archiving
 * it by hand would capture a half-finished session.
 */
export function resolveArchiveTradingDate(
  value: string,
  today: string,
  tradingDays: readonly string[],
): ArchiveTradingDateDecision {
  if (!isValidDateLabel(value)) return { ok: false, reason: "not_a_date_label" };
  if (value > today) return { ok: false, reason: "in_the_future" };
  if (value === today) return { ok: false, reason: "not_yet_closed" };
  if (isWeekendDate(value)) return { ok: false, reason: "not_a_trading_day" };
  if (tradingDays.length > 0) {
    const earliest = tradingDays.reduce((min, day) => (day < min ? day : min), tradingDays[0]);
    // Only enforce the calendar for dates the calendar actually covers.
    if (value >= earliest && !isTradingDate(value, [...tradingDays])) {
      return { ok: false, reason: "not_a_trading_day" };
    }
  }
  return { ok: true, tradingDate: value };
}

export async function archiveIntradaySession(
  now = new Date(),
  targetTradingDate?: string | null,
): Promise<{
  tradingDate: string;
  count: number;
} | null> {
  // 刚结束的那一场 —— 最后一个「收盘已过」的交易日
  let tradingDate: string;
  if (targetTradingDate) {
    const tradingDays = await fetchRecentTradingDays();
    const decision = resolveArchiveTradingDate(
      targetTradingDate,
      beijingDateLabel(now),
      tradingDays,
    );
    if (!decision.ok) {
      logWarn("channel_archive", "archive_rejected_trading_date", {
        kind: "intraday",
        requested: targetTradingDate,
        reason: decision.reason,
      });
      return null;
    }
    tradingDate = decision.tradingDate;
  } else {
    const lastClosed = await lastClosedSessionUtc(now);
    if (!lastClosed) {
      logInfo("channel_archive", "archive_skipped_calendar_unavailable", {
        kind: "intraday",
        tradingDate: beijingDateLabel(now),
      });
      return null;
    }
    tradingDate = lastClosed;
  }

  const intraday = await getIntradaySignalsForTradingDate(tradingDate, { includeCoverage: true });
  if (!isArchiveLedgerTrustworthy(intraday)) {
    logWarn("channel_archive", "archive_skipped_incomplete_ledger", {
      kind: "intraday",
      tradingDate,
      ...archiveLedgerLogFields(intraday),
      signals: intraday.totalSignals,
    });
    return null;
  }

  // 收盘归档前先把这一场的汇总补齐 —— 盘中汇总最后一次是 14:30，
  // 收盘那半小时（尾盘）的动静不在里面。归档的信号和汇总要对得上。
  // 只在「刚收盘的当天」补：休市日重跑一遍只是浪费。
  if (tradingDate === beijingDateLabel(now)) {
    await refreshIntradayDigest(now, {
      force: true,
      deadlineMs: ARCHIVE_FORCE_DIGEST_BUDGET_MS,
      followupExtraMs: ARCHIVE_FORCE_DIGEST_FOLLOWUP_MS,
      // 同上：归档路径不给第二轮额外预算，270 秒的合计不变。
      arbitrationExtraMs: 0,
    }).catch(() => null);
  }
  let digest = await readChannelDigestSnapshot("intraday", tradingDate);
  if (!digest) {
    // The live snapshot only holds the session that is currently on screen, so
    // a backfilled session usually has no summary rows left. Regenerate them
    // for that session only - writing them into the live snapshot would show
    // an old session on the live page.
    const computed = await computeIntradayDigestRecords(tradingDate);
    if (computed) {
      digest = {
        updatedAt: new Date().toISOString(),
        headline: computed.headline,
        channels: Object.fromEntries(computed.records.map((record) => [record.channel, record])),
      };
    }
  }
  // 归档前校验覆盖率：当日有买卖候选的频道必须都有汇总记录，
  // 缺的自动补跑一次，仍缺的落成可查状态。
  const coverage = await ensureIntradayDigestCoverage({
    tradingDate,
    intraday,
    digest: digest ?? null,
  });
  digest = coverage.digest;

  const finalIntraday = await getIntradaySignalsForTradingDate(tradingDate, { includeCoverage: true });
  const intradayFingerprint = archiveLedgerStateFingerprint(intraday);
  const finalIntradayFingerprint = archiveLedgerStateFingerprint(finalIntraday);
  if (!isArchiveLedgerTrustworthy(finalIntraday) || intradayFingerprint !== finalIntradayFingerprint) {
    logWarn("channel_archive", "archive_skipped_ledger_changed_during_digest", {
      kind: "intraday",
      tradingDate,
      before: archiveLedgerLogFields(intraday),
      after: archiveLedgerLogFields(finalIntraday),
      fingerprintChanged: intradayFingerprint !== finalIntradayFingerprint,
    });
    return null;
  }
  await upsertArchive("intraday", tradingDate, { ...finalIntraday, digest });

  // 缺口落成可查状态：/admin/paper-candidates 会把「哪些频道当日无汇总」列出来。
  await recordIntradayDigestGaps(coverage.gap).catch((error) => {
    logWarn("channel_archive", "intraday_digest_gap_persist_failed", {
      tradingDate,
      error: error instanceof Error ? error.message : String(error),
    });
  });

  // 归档完就把**实时快照**清掉。
  //
  // 不清的话它会在库里一直躺到下一个交易日的 15:06 —— 这期间
  // /intraday 在 09:25 之后（窗口判成 isToday）会把它读出来，
  // 用户看到的就是「今天的汇总其实是上一场收盘时写的那份」。
  // 这一场的内容已经随 payload 进了 ChannelSessionArchive，回看照旧能看。
  await clearRealtimeDigestSnapshot("intraday", tradingDate);

  return { tradingDate, count: finalIntraday.totalSignals };
}

/**
 * 清掉某一类汇总的实时快照（单频道记录 + 该类型的合并结果）。
 *
 * 归档已经把它复制进 ChannelSessionArchive，实时这份留着只会
 * 在下一个交易日的窗口里冒充当期内容。
 */
export async function clearRealtimeDigestSnapshot(
  kind: ArchiveKind,
  sessionDate?: string,
): Promise<number> {
  // The realtime snapshot is what the live page is currently showing. It may
  // only be cleared when the archived session is the one on screen. A backfill
  // of an older session must keep it: the archive already holds a copy of that
  // session's summary, and keeping the rows keeps the backfill idempotent
  // instead of replacing a good payload with an empty digest on a re-run.
  if (sessionDate && sessionDate !== beijingDateLabel(new Date())) {
    logInfo("channel_archive", "realtime_digest_snapshot_kept", {
      kind,
      sessionDate,
    });
    return 0;
  }
  const prefix = `${CHANNEL_KEY_PREFIX}:${kind}:`;
  const mergedKey = `channel_digest_${kind}`;
  const rows = await prisma.systemSettings.findMany({
    where: {
      OR: [
        { key: { startsWith: prefix } },
        { key: mergedKey },
      ],
    },
    select: { key: true },
  });
  const keys = realtimeSnapshotKeysAfterArchive(
    kind,
    rows.map((row) => row.key),
  );
  if (keys.length === 0) return 0;
  const removed = await prisma.systemSettings.deleteMany({
    where: { key: { in: keys } },
  });
  logInfo("channel_archive", "realtime_digest_snapshot_cleared", {
    kind,
    cleared: removed.count,
  });
  return removed.count;
}

/** 归档里的 LLM 汇总（每频道一份，读的时候按订阅过滤）。 */
export interface ArchivedDigest {
  updatedAt: string;
  headline: string | null;
  channels: Record<
    string,
    {
      channel: string;
      summary: string;
      points: string[];
      confirmedIds: string[];
      noiseIds: string[];
      model: string;
      updatedAt: string;
    }
  >;
}

/** 盘中交易的归档载荷 = 信号 + 那一场的 LLM 汇总。 */
export interface ArchivedIntradayPayload extends IntradayResult {
  digest?: ArchivedDigest | null;
}

/** 盘前计划的归档载荷 = 信号 + 那一场的 LLM 汇总。 */
export interface ArchivedPlanPayload extends PlanMessageResult {
  digest?: ArchivedDigest | null;
}

async function readArchivedPlanPayload(
  tradingDate: string,
): Promise<ArchivedPlanPayload | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "plan" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as ArchivedPlanPayload;
  } catch {
    return null;
  }
}

/**
 * 读某个交易日的**归档汇总**（盘前计划），按订阅过滤。
 *
 * 收盘后页面就切到下一场了 —— 这一场的结论得从归档里翻出来看。
 */
export async function readArchivedPlanDigestFor(
  tradingDate: string,
  channelNames: string[] | Set<string> | null,
): Promise<ChannelDigest | null> {
  const payload = await readArchivedPlanPayload(tradingDate);
  const snapshot = payload?.digest;
  if (!snapshot) return null;
  const allowed = channelNames ? new Set(channelNames) : null;
  const records = Object.values(snapshot.channels).filter(
    (record) => !allowed || allowed.has(record.channel),
  );
  return assembleDigestFromRecords("plan", records, {
    headline: snapshot.headline,
    updatedAt: snapshot.updatedAt,
  });
}

async function readArchivedIntradayPayload(
  tradingDate: string,
): Promise<ArchivedIntradayPayload | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "intraday" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as ArchivedIntradayPayload;
  } catch {
    return null;
  }
}

/**
 * 读某个交易日的**归档汇总**，按订阅过滤。
 *
 * 第二天开盘前打开页面，看到的就是上一场收盘时的汇总 ——
 * 不是实时那一份（那时候已经被下一场的汇总覆盖了）。
 */
export async function readArchivedIntradayDigestFor(
  tradingDate: string,
  channelNames: string[] | Set<string> | null,
): Promise<ChannelDigest | null> {
  const payload = await readArchivedIntradayPayload(tradingDate);
  const snapshot = payload?.digest;
  if (!snapshot) return null;
  const allowed = channelNames ? new Set(channelNames) : null;
  const records = Object.values(snapshot.channels).filter(
    (record) => !allowed || allowed.has(record.channel),
  );
  return assembleDigestFromRecords("intraday", records, {
    headline: snapshot.headline,
    updatedAt: snapshot.updatedAt,
  });
}

export async function readArchivedPlan(
  tradingDate: string,
): Promise<PlanMessageResult | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "plan" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as PlanMessageResult;
  } catch {
    return null;
  }
}

export async function readArchivedIntraday(
  tradingDate: string,
): Promise<IntradayResult | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "intraday" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as IntradayResult;
  } catch {
    return null;
  }
}

/**
 * 归档是**全局**落的库（所有频道一起算），所以读的时候必须按订阅过滤 ——
 * 频道内容是按订阅卖的，归档也不能把别人买的频道漏出去。
 *
 * channelIds 为 null 表示不限范围（内部用）。
 */
export function filterArchivedPlan(
  payload: PlanMessageResult,
  channelIds: string[] | null,
): PlanMessageResult {
  // 汇总是全局的，没按订阅过滤 —— 留在这里就等于把别人买的频道
  // 的要点发给用户了。汇总有单独的读法：readArchivedPlanDigestFor。
  const { digest: _digest, ...signals } = payload as ArchivedPlanPayload;
  if (!channelIds) return signals as PlanMessageResult;
  const allowed = new Set(channelIds);
  const groups = signals.groups
    .filter((group) => allowed.has(group.channelId))
    .map((group) => ({
      ...group,
      messages: group.messages.filter((message) => allowed.has(message.channelId)),
    }))
    .filter((group) => group.messages.length > 0);
  return {
    ...signals,
    groups,
    total: groups.reduce((sum, group) => sum + group.messages.length, 0),
    planCount: groups.reduce(
      (sum, group) => sum + group.messages.filter((m) => m.kind === "plan").length,
      0,
    ),
    reviewCount: groups.reduce(
      (sum, group) => sum + group.messages.filter((m) => m.kind === "review").length,
      0,
    ),
  };
}

export function filterArchivedIntraday(
  payload: IntradayResult,
  channelIds: string[] | null,
): IntradayResult {
  // 归档载荷里带着那一场的 LLM 汇总（每频道一份）。
  // **汇总必须整个拿掉** —— 它是全局的，没按订阅过滤，
  // 留在这里就等于把别人买的频道的要点发给用户了。
  // 汇总有单独的读法：readArchivedIntradayDigestFor，按订阅过滤后再组装。
  const { digest: _digest, ...signals } = payload as ArchivedIntradayPayload;
  // The archive stores the flag of the moment it was written, so an archived
  // session claims to be "today" forever. The page labels the session with it,
  // so it has to be recomputed for the date that is being read.
  const isToday = signals.date === beijingDateLabel(new Date());
  if (!channelIds) return { ...signals, isToday } as IntradayResult;
  const allowed = new Set(channelIds);
  const channels = signals.channels.filter((channel) =>
    allowed.has(channel.channelId),
  );
  const buyCount = channels.reduce((sum, c) => sum + c.buys.length, 0);
  const sellCount = channels.reduce((sum, c) => sum + c.sells.length, 0);
  return {
    ...signals,
    isToday,
    channels,
    buyCount,
    sellCount,
    totalSignals: buyCount + sellCount,
  } as IntradayResult;
}

/**
 * 按订阅读某一天的归档。
 *
 * 查不到就返回 null —— **不要退回实时数据**：历史日期回看拿实时数据顶上，
 * 等于显示的是别的日期的内容，看着就像回看坏了。
 */
function cropPlanMoved(
  result: PlanMessageResult,
  isAdmin: boolean,
): PlanMessageResult {
  return {
    ...result,
    movedMessages: cropMovedMessagesForRole(result.movedMessages, isAdmin),
  };
}

export async function readArchivedPlanFor(
  tradingDate: string,
  channelIds: string[] | null,
  opts: { isAdmin?: boolean } = {},
): Promise<PlanMessageResult | null> {
  const payload = await readArchivedPlan(tradingDate);
  if (!payload) return null;
  const filtered = filterArchivedPlan(payload, channelIds);

  /**
   * 把人工改判成盘前计划的消息补回去。
   *
   * 归档是那一天 09:40 的快照，而改判可能发生在快照之后 ——
   * 管理员说它是那一场的计划，它就该出现在那一页，
   * 不能因为快照早了一步就丢在那里。
   *
   * 按**它属于哪一场**来补：11-16 23:07 那条属于 11-17 那一场，
   * 补进 11-17，不补进别的日子。
   */
  const window = await planWindowForTradingDate(tradingDate);
  const overridden = await loadOverriddenPlanMessages(
    window.start,
    planSessionWindowEnd(window.end),
    channelIds,
  );
  if (overridden.length === 0) return cropPlanMoved(filtered, opts.isAdmin === true);

  const known = new Set(
    filtered.groups.flatMap((group) => group.messages.map((m) => m.id)),
  );
  const extra = overridden.filter((row) => !known.has(row.id));
  if (extra.length === 0) return cropPlanMoved(filtered, opts.isAdmin === true);

  const overrides = await readOverrides(extra.map((row) => row.id));
  const groups = new Map(
    filtered.groups.map((group) => [
      group.channelId,
      { ...group, messages: [...group.messages] },
    ]),
  );
  let planCount = filtered.planCount;
  let reviewCount = filtered.reviewCount;
  for (const row of extra) {
    const content = appendUniqueOcrText(
      row.content,
      row.imagesList
        .map((image) => image.ocrText)
        .filter((text): text is string => Boolean(text)),
    );
    if (!content.trim()) continue;
    const override = overrides.get(row.id);
    const kind = override === "review" ? "review" : "plan";
    if (kind === "plan") planCount += 1;
    else reviewCount += 1;
    const group = groups.get(row.channel.id) ?? {
      channelId: row.channel.id,
      name: row.channel.name,
      icon: row.channel.icon,
      messages: [],
    };
    group.messages.push({
      id: row.id,
      channelId: row.channel.id,
      channelName: row.channel.name,
      channelIcon: row.channel.icon,
      content,
      createdAt: row.createdAt.toISOString(),
      kind,
      matched: [],
      override: override ?? "plan",
      hasImage: Boolean(row.images),
    });
    groups.set(row.channel.id, group);
  }
  const list = Array.from(groups.values()).sort((a, b) => {
    const lastA = a.messages[0]?.createdAt ?? "";
    const lastB = b.messages[0]?.createdAt ?? "";
    return lastB.localeCompare(lastA);
  });
  const moved = cropMovedMessagesForRole(
    [...(filtered.movedMessages ?? [])],
    opts.isAdmin === true,
  );
  return {
    ...filtered,
    groups: list,
    total: planCount + reviewCount,
    planCount,
    reviewCount,
    movedMessages: moved,
  };
}

/**
 * Beijing wall-clock label of a message inside an archived session.
 *
 * The archived payload stores "HH:MM" for its own entries, so a message that
 * is added later has to use the same shape.
 */
function archivedIntradayTimeLabel(createdAt: Date): string {
  return new Date(createdAt.getTime() + 8 * 3600_000).toISOString().slice(11, 16);
}

/**
 * Read one archived intraday session for a subscriber.
 *
 * The archive is the snapshot taken at the close, but a human verdict that was
 * changed afterwards still belongs to that session. The overlay mirrors the
 * live page: an administrator who judged a message to be a trade gets it in
 * the archived trade list, and a message that stopped being a trade leaves the
 * list (admins still see it in the moved list so the decision can be undone).
 */
export interface OverriddenIntradayMessage {
  id: string;
  content: string;
  createdAt: Date;
  images?: string | null;
  channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
  imagesList: { ocrText: string | null }[];
}

/**
 * Merge the human verdicts that were made after the snapshot into an archived
 * session.
 *
 * A message that was judged to be a trade after the close belongs to that
 * session, and a message that stopped being a trade leaves it. Everything the
 * archive already contains stays untouched unless a verdict says otherwise.
 */
export function applyIntradayOverrideOverlay(
  filtered: IntradayResult,
  overrides: ReadonlyMap<string, OverrideKind>,
  overridden: readonly OverriddenIntradayMessage[],
): {
  channels: IntradayChannel[];
  buyCount: number;
  sellCount: number;
  totalSignals: number;
  moved: MovedIntradaySignal[];
} {
  const channels: IntradayChannel[] = filtered.channels.map((channel) => ({
    ...channel,
    buys: [...channel.buys],
    sells: [...channel.sells],
  }));
  const moved: MovedIntradaySignal[] = [...(filtered.movedMessages ?? [])];
  const known = new Set(
    channels.flatMap((channel) => [...channel.buys, ...channel.sells].map((item) => item.id)),
  );

  const dropWhenRejudged = (
    channel: IntradayChannel,
    items: IntradaySignal[],
  ): IntradaySignal[] => items.filter((item) => {
    const override = overrides.get(item.id);
    if (!override || override === item.action) return true;
    moved.push({
      id: item.id,
      channelId: item.channelId,
      channelName: channel.name,
      content: item.content,
      createdAt: item.createdAt,
      timeLabel: item.timeLabel,
      matched: item.matched,
      override,
    });
    return false;
  });

  for (const channel of channels) {
    channel.buys = dropWhenRejudged(channel, channel.buys);
    channel.sells = dropWhenRejudged(channel, channel.sells);
  }

  for (const row of overridden) {
    const override = overrides.get(row.id);
    if (override !== "buy" && override !== "sell") continue;
    if (known.has(row.id)) continue;
    const content = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText).filter((text): text is string => Boolean(text)),
    );
    if (!content.trim()) continue;
    let channel = channels.find((entry) => entry.channelId === row.channel.id);
    if (!channel) {
      channel = {
        channelId: row.channel.id,
        name: row.channel.name,
        icon: row.channel.icon,
        buys: [],
        sells: [],
        total: 0,
      };
      channels.push(channel);
    }
    const item: IntradaySignal = {
      id: row.id,
      channelId: row.channel.id,
      content,
      createdAt: row.createdAt.toISOString(),
      timeLabel: archivedIntradayTimeLabel(row.createdAt),
      action: override,
      matched: [],
      override,
    };
    if (override === "buy") channel.buys.push(item);
    else channel.sells.push(item);
  }

  for (const channel of channels) {
    channel.total = channel.buys.length + channel.sells.length;
  }
  const buyCount = channels.reduce((sum, channel) => sum + channel.buys.length, 0);
  const sellCount = channels.reduce((sum, channel) => sum + channel.sells.length, 0);
  return {
    channels,
    buyCount,
    sellCount,
    totalSignals: buyCount + sellCount,
    moved,
  };
}

export async function readArchivedIntradayFor(
  tradingDate: string,
  channelIds: string[] | null,
  opts: { isAdmin?: boolean } = {},
): Promise<IntradayResult | null> {
  const payload = await readArchivedIntraday(tradingDate);
  if (!payload) return null;
  const filtered = filterArchivedIntraday(payload, channelIds);
  const isAdmin = opts.isAdmin === true;
  const window = intradayWindowForTradingDate(tradingDate);
  const overridden = await loadOverriddenIntradayMessages(window.start, window.end, channelIds);
  if (overridden.length === 0) {
    return { ...filtered, movedMessages: cropMovedMessagesForRole(filtered.movedMessages, isAdmin) };
  }

  const overrides = await readOverrides(overridden.map((row) => row.id));
  const merged = applyIntradayOverrideOverlay(filtered, overrides, overridden);
  return {
    ...filtered,
    channels: merged.channels,
    buyCount: merged.buyCount,
    sellCount: merged.sellCount,
    totalSignals: merged.totalSignals,
    movedMessages: cropMovedMessagesForRole(merged.moved, isAdmin),
  };
}

/** 有归档的日期列表（倒序）。 */
/** Result of one nightly correction pass over the archived sessions. */
export interface ArchiveCorrectionResult {
  checked: number;
  corrected: string[];
  flaggedForDigest: string[];
}

/**
 * Nightly pass: rewrite an archived session whose stored signal payload no
 * longer matches the live ledger.
 *
 * An archive is a snapshot by design - it is not recomputed on every read.
 * But a human override after the close changes the confirmed set, so the
 * snapshot drifts. This job recomputes the signal payload of every archived
 * session in the window, compares the ledger fingerprint, and rewrites only
 * the rows that drifted. The digest is intentionally NOT regenerated here:
 * digest regeneration is expensive (LLM calls) and not time-critical, so a
 * drifted session is flagged in SystemSettings for the nightly digest job to
 * pick up. Profit-affecting data (paper ledger, leaderboard) is already
 * updated synchronously by the override path (#53); this pass only corrects
 * the read-side archive.
 */
export async function correctStaleArchiveDigests(
  options: { days?: number } = {},
): Promise<ArchiveCorrectionResult> {
  const days = Math.max(1, Math.min(90, Math.floor(options.days ?? 30)));
  const dates = await listArchivedDates(days);
  const corrected: string[] = [];
  const flagged: string[] = [];

  for (const tradingDate of dates) {
    // Skip non-trading dates defensively; the archive only holds trading days,
    // but a hand-written row could point at a weekend.
    if (!isValidDateLabel(tradingDate)) continue;

    for (const kind of ["intraday", "plan"] as const) {
      const stored = await prisma.channelSessionArchive.findUnique({
        where: { tradingDate_kind: { tradingDate, kind } },
        select: { payload: true },
      });
      if (!stored) continue;

      let storedFingerprint: string | null = null;
      try {
        const payload = JSON.parse(stored.payload) as PlanMessageResult | IntradayResult;
        storedFingerprint = archiveLedgerStateFingerprint(payload);
      } catch {
        continue;
      }

      const live =
        kind === "intraday"
          ? await getIntradaySignalsForTradingDate(tradingDate, { includeCoverage: true })
          : await getPlanMessagesForTradingDate(tradingDate, { includeCoverage: true });
      const liveFingerprint = archiveLedgerStateFingerprint(live);

      if (storedFingerprint === liveFingerprint) continue;

      // The payload drifted. Rewrite the signals and keep the existing digest:
      // the digest is a summary of the old confirmed set and gets refreshed by
      // the flagged nightly job, not inline here.
      let digest: ArchivedDigest | null = null;
      try {
        const payload = JSON.parse(stored.payload) as { digest?: ArchivedDigest | null };
        digest = payload.digest ?? null;
      } catch {
        digest = null;
      }
      await upsertArchive(kind, tradingDate, { ...live, digest });

      corrected.push(`${kind}:${tradingDate}`);
      if (!flagged.includes(tradingDate)) flagged.push(tradingDate);
      logInfo("channel_archive", "archive_corrected_signal_drift", {
        kind,
        tradingDate,
      });
    }
  }

  if (flagged.length > 0) {
    await prisma.systemSettings.upsert({
      where: { key: "archive_digest_correction_pending" },
      update: { value: JSON.stringify({ dates: flagged, flaggedAt: new Date().toISOString() }) },
      create: {
        key: "archive_digest_correction_pending",
        value: JSON.stringify({ dates: flagged, flaggedAt: new Date().toISOString() }),
      },
    });
  }

  return { checked: dates.length, corrected, flaggedForDigest: flagged };
}

export async function listArchivedDates(limit = 60): Promise<string[]> {
  const rows = await prisma.channelSessionArchive.findMany({
    orderBy: { tradingDate: "desc" },
    take: limit * 2,
    select: { tradingDate: true },
    distinct: ["tradingDate"],
  });
  return rows.map((row) => row.tradingDate);
}
