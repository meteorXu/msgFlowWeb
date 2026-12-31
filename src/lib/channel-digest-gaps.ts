import { prisma } from "@/lib/db";
import type { ChannelDigestFailure, DigestKind } from "@/lib/channel-digest";

/**
 * 汇总缺口与失败原因的可查状态（#136）。
 *
 * 背景：规则判出的买卖候选如果「从没被 LLM 表态」或者「频道当日根本没有汇总」，
 * 过去是静默丢弃的 —— 队列里只能看到 digest_unreviewed / digest_missing，看不到**为什么**。
 *
 * 这里把两件事落成可查状态：
 *   1. 每轮汇总每个频道的失败原因（`channel_digest_failures:<kind>`）；
 *   2. 收盘归档后「当日有买卖候选、却没有任何汇总记录」的频道（`channel_digest_gaps:intraday`）。
 *
 * 只写 SystemSettings，不碰模拟盘的任何判定。
 */

export const CHANNEL_DIGEST_FAILURE_KEY_PREFIX = "channel_digest_failures:";
export const INTRADAY_DIGEST_GAP_KEY = "channel_digest_gaps:intraday";
/** 缺口记录最多保留多少场（按交易日倒序）。 */
export const DIGEST_GAP_MAX_SESSIONS = 30;

export function channelDigestFailureKey(kind: DigestKind): string {
  return `${CHANNEL_DIGEST_FAILURE_KEY_PREFIX}${kind}`;
}

/**
 * 一条失败记录：某个频道在**某一轮**汇总里没总结出来的原因。
 *
 * `roundAt` 是这一轮汇总的时间。盘中一天跑多轮（09:30/10:00/…/14:30 + 15:05 归档补跑），
 * 同一个频道可能在 13:30 因 deadline_exceeded 失败、15:05 补跑成功。面板要能看到
 * 「当天中途失败过」，所以失败记录按轮次累积，而不是只留最后一轮。
 */
export interface ChannelDigestFailureRoundEntry extends ChannelDigestFailure {
  /** 这一轮汇总的时间（ISO）。 */
  roundAt: string;
}

export interface ChannelDigestFailureState {
  kind: DigestKind;
  sessionDate: string | null;
  updatedAt: string;
  /** 最近一轮的失败（向后兼容旧读者）。 */
  failures: ChannelDigestFailure[];
  /**
   * 当日所有轮次的失败（含轮次时间），按时间正序。同一交易日只增不减；
   * 换交易日清空。面板用它展示「当天中途失败的频道与原因」。
   */
  rounds: ChannelDigestFailureRoundEntry[];
}

export interface DigestGapChannel {
  channelId: string;
  channel: string;
  /** 这个频道当日的买卖候选条数。 */
  candidateCount: number;
}

export interface IntradayDigestGapRecord {
  tradingDate: string;
  checkedAt: string;
  /** 是否自动补跑过一次。 */
  retried: boolean;
  /** 补跑后补回来的频道数。 */
  recovered: number;
  /** 仍然没有汇总记录的频道。 */
  missing: DigestGapChannel[];
}

export interface IntradayDigestGapState {
  updatedAt: string;
  sessions: IntradayDigestGapRecord[];
}

/** 最小写入接口：既接受真实 Prisma client，也接受单测里的假实现。 */
export interface DigestGapSettingsStore {
  systemSettings: {
    findUnique(args: { where: { key: string }; select?: { value: true } }): Promise<{ value: string } | null>;
    upsert(args: {
      where: { key: string };
      update: { value: string; description?: string };
      create: { key: string; value: string; description?: string };
    }): Promise<unknown>;
  };
}

function defaultStore(): DigestGapSettingsStore {
  return prisma as unknown as DigestGapSettingsStore;
}

/**
 * 纯函数：找出「当日有买卖候选、但没有任何汇总记录」的频道。
 *
 * 匹配口径和模拟盘一致：先按稳定 channelId 匹配；只有**没有 channelId 的旧记录**
 * 才允许按频道名兜底（改名/重名的频道不能靠名字蒙混过关）。
 */
export function detectMissingDigestChannels(params: {
  candidates: readonly { channelId: string; channel: string; count: number }[];
  digestRecords: readonly { channelId?: string | null; channel: string }[];
}): DigestGapChannel[] {
  const coveredIds = new Set<string>();
  const legacyNames = new Set<string>();
  for (const record of params.digestRecords) {
    if (record.channelId) coveredIds.add(record.channelId);
    else if (record.channel) legacyNames.add(record.channel);
  }

  const missing: DigestGapChannel[] = [];
  for (const candidate of params.candidates) {
    if (candidate.count <= 0) continue;
    if (coveredIds.has(candidate.channelId)) continue;
    if (legacyNames.has(candidate.channel)) continue;
    missing.push({
      channelId: candidate.channelId,
      channel: candidate.channel,
      candidateCount: candidate.count,
    });
  }
  return missing;
}

/** 纯函数：把一场的缺口记录并进状态（同一交易日覆盖，保留最近 N 场）。 */
export function upsertIntradayDigestGap(
  state: IntradayDigestGapState | null,
  record: IntradayDigestGapRecord,
  maxSessions: number = DIGEST_GAP_MAX_SESSIONS,
): IntradayDigestGapState {
  const sessions = (state?.sessions ?? []).filter(
    (session) => session.tradingDate !== record.tradingDate,
  );
  sessions.push(record);
  sessions.sort((a, b) => (a.tradingDate < b.tradingDate ? 1 : -1));
  return {
    updatedAt: new Date().toISOString(),
    sessions: sessions.slice(0, Math.max(1, maxSessions)),
  };
}

export async function readChannelDigestFailures(
  kind: DigestKind,
  store: DigestGapSettingsStore = defaultStore(),
): Promise<ChannelDigestFailureState | null> {
  const row = await store.systemSettings.findUnique({
    where: { key: channelDigestFailureKey(kind) },
    select: { value: true },
  });
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as ChannelDigestFailureState;
    if (!parsed || !Array.isArray(parsed.failures)) return null;
    // 旧格式没有 rounds 字段：把它当成「只有一轮、没有轮次时间」的状态，
    // 这样升级后面板不会因为缺字段而白屏。
    if (!Array.isArray(parsed.rounds)) parsed.rounds = [];
    return parsed;
  } catch {
    return null;
  }
}

/** 每个交易日最多保留多少条失败记录（跨轮次累积，防止异常日无限增长）。 */
export const DIGEST_FAILURE_MAX_ENTRIES_PER_SESSION = 500;

/** 纯函数：把这一轮的失败并进当日状态（同一交易日累积，换交易日清空）。 */
export function mergeChannelDigestFailures(
  previous: ChannelDigestFailureState | null,
  params: {
    kind: DigestKind;
    sessionDate: string | null;
    failures: readonly ChannelDigestFailure[];
    roundAt: string;
  },
  maxEntries: number = DIGEST_FAILURE_MAX_ENTRIES_PER_SESSION,
): ChannelDigestFailureState {
  const sameSession = previous !== null && previous.sessionDate === params.sessionDate;
  const carried: ChannelDigestFailureRoundEntry[] = sameSession
    ? (previous.rounds ?? []).map((entry) => ({ ...entry }))
    : [];
  for (const failure of params.failures) {
    carried.push({ ...failure, roundAt: params.roundAt });
  }
  const limited = carried.length > maxEntries
    ? carried.slice(carried.length - maxEntries)
    : carried;
  return {
    kind: params.kind,
    sessionDate: params.sessionDate,
    updatedAt: params.roundAt,
    // 最近一轮：没有本轮失败时为空数组（表示这一轮全成功）。
    failures: [...params.failures],
    rounds: limited.sort((a, b) => (a.roundAt < b.roundAt ? -1 : a.roundAt > b.roundAt ? 1 : 0)),
  };
}

/**
 * 记录本轮每个失败频道的原因。
 *
 * 以前是整体覆盖：15:05 归档补跑成功后把中途的 deadline_exceeded 覆盖成空，
 * 面板上就看不到 13:30 / 14:30 两轮整批失败了。现在按交易日**累积**所有轮次
 * （带 roundAt），换交易日才清空；`failures` 字段仍只放最近一轮，旧读者不受影响。
 */
export async function recordChannelDigestFailures(params: {
  kind: DigestKind;
  sessionDate: string | null;
  failures: readonly ChannelDigestFailure[];
  /** 这一轮汇总的时间；默认现在。 */
  roundAt?: string;
  store?: DigestGapSettingsStore;
}): Promise<void> {
  const store = params.store ?? defaultStore();
  const previous = await readChannelDigestFailures(params.kind, store);
  const value = mergeChannelDigestFailures(previous, {
    kind: params.kind,
    sessionDate: params.sessionDate,
    failures: params.failures,
    roundAt: params.roundAt ?? new Date().toISOString(),
  });
  const key = channelDigestFailureKey(params.kind);
  await store.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(value), description: `${params.kind} 汇总失败原因` },
    create: { key, value: JSON.stringify(value), description: `${params.kind} 汇总失败原因` },
  });
}

export async function readIntradayDigestGaps(
  store: DigestGapSettingsStore = defaultStore(),
): Promise<IntradayDigestGapState | null> {
  const row = await store.systemSettings.findUnique({
    where: { key: INTRADAY_DIGEST_GAP_KEY },
    select: { value: true },
  });
  if (!row) return null;
  try {
    const parsed = JSON.parse(row.value) as IntradayDigestGapState;
    if (!parsed || !Array.isArray(parsed.sessions)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** 归档后把「哪些频道当日没有汇总」落成可查状态。 */
export async function recordIntradayDigestGaps(
  record: IntradayDigestGapRecord,
  store: DigestGapSettingsStore = defaultStore(),
): Promise<IntradayDigestGapState> {
  const current = await readIntradayDigestGaps(store);
  const next = upsertIntradayDigestGap(current, record);
  await store.systemSettings.upsert({
    where: { key: INTRADAY_DIGEST_GAP_KEY },
    update: { value: JSON.stringify(next), description: "盘中汇总缺口（当日有买卖候选但无汇总）" },
    create: {
      key: INTRADAY_DIGEST_GAP_KEY,
      value: JSON.stringify(next),
      description: "盘中汇总缺口（当日有买卖候选但无汇总）",
    },
  });
  return next;
}
