import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import { extractJsonObject } from "@/lib/json-extract";
import {
  DIGEST_MAX_CANDIDATES as INTRADAY_DIGEST_MAX,
  DIGEST_PER_CHANNEL_LIMIT as INTRADAY_DIGEST_LIMIT,
  getIntradaySignals,
  getIntradaySignalsForTradingDate,
} from "@/lib/intraday-signals";
import {
  DIGEST_MAX_CANDIDATES as PLAN_DIGEST_MAX,
  DIGEST_PER_CHANNEL_LIMIT as PLAN_DIGEST_LIMIT,
  getPlanMessages,
} from "@/lib/plan-messages";
import { getVisibleChannelNames } from "@/lib/subscription-scope";
import {
  CHANNEL_KEY_PREFIX,
  channelDigestKey,
  staleChannelDigestKeys,
  filterDigestRecordsForSession,
} from "@/lib/channel-digest-keys";
import { enqueuePaperRebuild } from "@/lib/paper-rebuild-jobs";
import { logInfo } from "@/lib/server-log";
import { beijingDateLabel, beijingTimeLabel, inIntradayWindow, inPlanWindow } from "@/lib/session-window";

/**
 * 盘前计划 / 盘中交易的 LLM 汇总。
 *
 * **按频道分开总结，再合并。**
 *
 * 为什么不是一把梭：
 *   之前把所有频道的消息一次性丢给模型（80 条），让它逐条判断
 *   confirmed/noise。M3.1 系列强制自适应思考，思考和正文共用 max_tokens，
 *   4000 的预算被思考吃光 —— 模型只返回一个 thinking 块、没有正文，
 *   整个汇总直接失败（content 为空）。
 *
 * 分频道之后：一次只处理十来个条，思考短得多，预算够用；
 * 而且每个要点天然带着来源频道，页面能按频道分组。
 */

export type DigestKind = "plan" | "intraday";

export interface ChannelDigest {
  kind: DigestKind;
  updatedAt: string;
  /** 一句话概括 */
  headline: string;
  /** 分条要点，形如「频道名｜要点」 */
  points: string[];
  /** 判定为「其实不算」的消息 id —— 页面把它们标成噪音 */
  noiseIds: string[];
  /** 判定为「确实是」的消息 id —— 模型只审了其中一部分，其余两个集合之外的算「未复核」 */
  confirmedIds: string[];
  /** 参与汇总的原始条数 */
  sourceCount: number | null;
  model: string | null;
}

const SETTING_KEYS: Record<DigestKind, string> = {
  plan: "channel_digest_plan",
  intraday: "channel_digest_intraday",
};

/**
 * 每个频道单独存一份汇总。
 *
 * 汇总的价值在于「按频道看」—— 频道是付费内容，
 * 所以每个用户看到的汇总只能是**他订阅的频道**那些。
 * 把每个频道的摘要单独存下来，页面按订阅组装即可 ——
 * 同一份摘要多个用户共用，不用重复调模型。
 */
// The key rule lives in channel-digest-keys.ts so every reader/writer shares
// exactly one definition (and its cleanup helpers) instead of drifting copies.

/**
 * 删掉这一轮没有信号的频道留下的旧记录。
 *
 * 不删的话，它会带着前几天的要点继续出现在汇总里 ——
 * 2026-11-18 就出现过「BS小圈」11-17 的要点混进 11-18 的汇总
 * （那个频道当天没有命中信号，这一轮压根没写它那份，旧的就一直躺着）。
 */
async function pruneStaleChannelDigests(
  kind: DigestKind,
  currentChannels: string[],
): Promise<void> {
  const prefix = `${CHANNEL_KEY_PREFIX}:${kind}:`;
  const current = new Set(
    currentChannels.map((channel) => channelDigestKey(kind, channel)),
  );
  const rows = await prisma.systemSettings.findMany({
    where: { key: { startsWith: prefix } },
    select: { key: true },
  });
  const stale = staleChannelDigestKeys(
    rows.map((row) => row.key),
    Array.from(current),
  );
  if (stale.length === 0) return;
  await prisma.systemSettings.deleteMany({ where: { key: { in: stale } } });
  logInfo("research_digest", "stale_channel_digests_pruned", {
    kind,
    pruned: stale.length,
  });
}

/**
 * 喂给模型的单条内容长度上限。
 *
 * 以前是 220 字：一条把计划、价位、止损写全的长文会被截成半句，
 * 模型只能看到前半段，后面的结论就丢了。盘前计划本来就常常是
 * 一条几百字的整段思路，按 2000 字留，正常的长文都能完整进模型。
 */
const ITEM_CLIP = 2000;
/**
 * 单个频道一次汇总的字符预算。
 *
 * 这个预算替代了原来的「每频道最多 12 条」。12 条是个致命的截断：
 * 候选消息按时间正序进来，取前 12 条等于只保留窗口**最早**的一段。
 * 2026-11-24 的 00:00 汇总就是这么出错的 —— 复盘哥在
 * 2026-11-23 15:05–23:36 发了 55 条，12 条的帽子把 23 点之后
 * 写的次日计划全挡在外面，用户看到的自然不是「截至 0 点」的内容。
 *
 * 现在按字符预算取，并且**从最新往回取**：越接近汇总时刻的计划
 * 越重要，超预算时先丢最早的那些。盘前计划一个频道一天通常只有
 * 几十条、几千到一两万字，60,000 字足够整段放进去。
 */
const PER_CHANNEL_CHAR_BUDGET = 60_000;
/**
 * 一次最多总结几个频道。
 *
 * 频道级的摘要要存下来给用户按订阅取用 —— 用户的订阅频道
 * 可能在列表的任意位置，所以要覆盖足够多。
 *
 * **这个数不能太小** —— 超出的频道这一轮不会被总结，
 * 它的旧记录又会被清掉，于是这个频道就彻底从汇总里消失了
 * （2026-11-18：一个交易日有 39 个频道有信号，已经贴着 40 的边）。
 */
const MAX_CHANNELS = 150;
/** 几个频道并发总结。 */
const CHANNEL_CONCURRENCY = 4;
/**
 * 单频道摘要的输出预算。
 *
 * 汇总是按频道做的，一个频道一天的交易信号可能几十上百条 ——
 * 模型要逐条判断 confirmed/noise，思考不短。预算给小了它只返回
 * thinking 块、没有正文，整个汇总就废了（2026-11-16 踩过）。
 */
const CHANNEL_MAX_OUTPUT_TOKENS = 16000;
/** 合并摘要的输出预算。 */
const MERGE_MAX_OUTPUT_TOKENS = 4000;

export interface DigestCandidate {
  id: string;
  /** Stable channel identity; survives renames. */
  channelId: string;
  channel: string;
  /** Human label for the prompt (HH:mm Beijing). */
  time: string;
  /** ISO timestamp of the message; the bounded replay boundary comes from it. */
  createdAt?: string;
  content: string;
}

/**
 * 按字符预算给一个频道选材：优先保留**最新**的消息。
 *
 * 输入按时间正序（fetchWindowMessages 的排序），输出也按时间正序 ——
 * 模型看到的还是正常的先后顺序，只是把最早的超预算部分丢掉了。
 */
export function selectDigestItemsByBudget(
  items: DigestCandidate[],
  charBudget: number = PER_CHANNEL_CHAR_BUDGET,
): DigestCandidate[] {
  const picked: DigestCandidate[] = [];
  let used = 0;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    // 估算这一条进 prompt 之后的体积：正文截断 + id/时间/频道名开销
    const cost = Math.min(item.content.length, ITEM_CLIP) + 64;
    if (picked.length > 0 && used + cost > charBudget) break;
    picked.push(item);
    used += cost;
  }
  return picked.reverse();
}

const PLAN_CHANNEL_PROMPT = [
  "你在整理一个 A 股内容平台的「盘前计划」摘要。",
  "下面这些消息**全部来自同一个频道**，是收盘后到次日开盘前发的计划类内容。",
  "你的任务：",
  "1. 挑出**真正的次日计划**（说了打算买什么、卖什么、关注什么方向、什么价位、什么节奏）。",
  "2. 讨论、寒暄、复述行情、纯情绪表达 —— 这些不算计划，放进 noiseIds。",
  "3. 把有效计划拢成几句要点，同方向的合并，保留具体的票、方向、价位和操作。",
  "4. 要点里**不要写频道名**（合并的时候统一加）。",
  "严禁编造材料里没有的股票、价位或结论。",
  "只输出一个 JSON 对象：",
  '{"summary":"这个频道的一句话基调","points":["要点1","要点2"],"confirmedIds":["确实是计划的消息id"],"noiseIds":["不算计划的消息id"]}',
  "points 最多 5 条，每条不超过 40 字。confirmedIds 和 noiseIds 只能来自输入里给出的 id，两者不要重叠。",
].join("\n");

const INTRADAY_CHANNEL_PROMPT = [
  "你在整理一个 A 股内容平台的「盘中交易」摘要。",
  "下面这些消息**全部来自同一个频道**，是交易时段内发出的、规则判定为买入/卖出的消息。",
  "你的任务：",
  "1. 挑出**真的发生了交易动作**的：明确说了买/卖/加/减/清仓，并且指向某个标的。",
  "2. 只是复述、讨论、假设、反驳、问别人 —— 这些不算交易动作，放进 noiseIds。",
  "3. 把有效动作拢成几句要点，合并同一标的的重复动作，写清楚买还是卖、什么票。",
  "4. 要点里**不要写频道名**（合并的时候统一加）。",
  "严禁编造材料里没有的股票或方向。",
  "只输出一个 JSON 对象：",
  '{"summary":"这个频道的一句话基调","points":["要点1","要点2"],"confirmedIds":["确实是交易动作的消息id"],"noiseIds":["不算交易动作的消息id"]}',
  "points 最多 5 条，每条不超过 40 字。confirmedIds 和 noiseIds 只能来自输入里给出的 id，两者不要重叠。",
].join("\n");

const MERGE_PROMPT = [
  "下面是若干个频道各自的摘要。请合并成一份整体摘要。",
  "要求：",
  "1. headline 写一句话概括整体基调（市场层面的，不要专指某一个频道）。",
  "2. points 保留各频道的要点，**每条前面加上「频道名｜」**，频道名照抄输入里给的。",
  "   整体性的结论（不专属于某一个频道）才写不带「｜」的要点。",
  "3. 不要编造输入里没有的内容。",
  "只输出一个 JSON 对象：",
  '{"headline":"一句话概括","points":["频道名｜要点1","要点2"]}',
  "points 最多 12 条，每条不超过 44 字（频道名前缀另算）。",
].join("\n");

function buildItems(items: DigestCandidate[]): string {
  return items
    .map(
      (item) =>
        `[${item.id}] ${item.time} ${item.channel}｜${item.content.slice(0, ITEM_CLIP)}`,
    )
    .join("\n");
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

interface ChannelSummary {
  channelId: string;
  channel: string;
  summary: string;
  points: string[];
  confirmedIds: string[];
  noiseIds: string[];
  /** 这一档用的模型 */
  model: string;
  /** 实际送入模型的原始消息条数 */
  sourceCount: number;
}

/**
 * 把频道摘要落成可存的记录。生成路径和归档回填路径必须走同一个函数 ——
 * 2026-12-17 归档回填自己拼了一份记录、漏了 sourceCount，页面就显示「汇总 0 条」。
 */
export function buildChannelDigestRecords(
  summaries: ChannelSummary[],
  updatedAt: string,
  sessionDate?: string,
): ChannelDigestRecord[] {
  return summaries.map((summary) => ({
    channelId: summary.channelId,
    channel: summary.channel,
    summary: summary.summary,
    points: summary.points,
    confirmedIds: summary.confirmedIds,
    noiseIds: summary.noiseIds,
    model: summary.model,
    sourceCount: summary.sourceCount,
    updatedAt,
    sessionDate,
  }));
}

/** 总结一个频道。返回 null 表示这个频道没总结出来。 */
async function summarizeChannel(
  kind: DigestKind,
  channelId: string,
  channel: string,
  items: DigestCandidate[],
): Promise<ChannelSummary | null> {
  const llm = await callLLM({
    messages: [
      {
        role: "system",
        content:
          kind === "plan" ? PLAN_CHANNEL_PROMPT : INTRADAY_CHANNEL_PROMPT,
      },
      {
        role: "user",
        content: `以下是 ${items.length} 条消息，每行开头方括号里是消息 id：\n\n${buildItems(items)}`,
      },
    ],
    purpose: `channel_digest_${kind}_channel`,
    maxTokens: CHANNEL_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    timeoutMs: 90_000,
  });
  if (!llm.ok) return null;

  const obj = extractJsonObject(llm.content);
  if (!obj) return null;

  const realIds = new Set(items.map((i) => i.id));
  const noiseIds = asStringArray(obj.noiseIds).filter((id) => realIds.has(id));
  const confirmedIds = asStringArray(obj.confirmedIds).filter(
    (id) => realIds.has(id) && !noiseIds.includes(id),
  );

  return {
    channelId,
    channel,
    summary: typeof obj.summary === "string" ? obj.summary.trim() : "",
    points: asStringArray(obj.points).slice(0, 5),
    confirmedIds,
    noiseIds,
    model: llm.model,
    sourceCount: items.length,
  };
}

/** 把各频道的摘要合成一份（输入很小，预算充足）。 */
async function mergeSummaries(
  kind: DigestKind,
  summaries: ChannelSummary[],
): Promise<{ headline: string; points: string[] }> {
  const fallback = {
    headline: summaries[0]?.summary ?? "",
    points: summaries.flatMap((s) => s.points.map((p) => `${s.channel}｜${p}`)),
  };
  if (summaries.length === 0) return fallback;

  const llm = await callLLM({
    messages: [
      { role: "system", content: MERGE_PROMPT },
      {
        role: "user",
        content: summaries
          .map((s) => `【${s.channel}】${s.summary}\n${s.points.map((p) => `- ${p}`).join("\n")}`)
          .join("\n\n"),
      },
    ],
    purpose: `channel_digest_${kind}_merge`,
    maxTokens: MERGE_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    timeoutMs: 60_000,
  });
  if (!llm.ok) return fallback;

  const obj = extractJsonObject(llm.content);
  if (!obj) return fallback;
  const headline = typeof obj.headline === "string" ? obj.headline.trim() : fallback.headline;
  const points = asStringArray(obj.points).slice(0, 12);
  return { headline: headline || fallback.headline, points: points.length > 0 ? points : fallback.points };
}

/** 并发跑，但别一次开太多。 */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results.push(await worker(items[index]));
    }
  });
  await Promise.all(runners);
  return results;
}

export type DigestSkipReason =
  | "no_source"
  | "llm_failed"
  | "unparsable"
  | "outside_window";

export interface DigestResult {
  digest: ChannelDigest | null;
  /** 没做成的话，原因是什么 —— cron 日志里要能一眼看出来是哪一种 */
  reason?: DigestSkipReason;
  detail?: string;
}

async function refreshDigest(
  kind: DigestKind,
  candidates: DigestCandidate[],
  sessionDate: string | null = null,
): Promise<DigestResult> {
  if (candidates.length === 0) return { digest: null, reason: "no_source" };

  // 按频道分组 —— 键用稳定 channelId，名字只是展示；两个频道重名不会串。
  const byChannel = new Map<string, DigestCandidate[]>();
  for (const item of candidates) {
    const list = byChannel.get(item.channelId) ?? [];
    list.push(item);
    byChannel.set(item.channelId, list);
  }
  const groups = Array.from(byChannel.entries())
    .slice(0, MAX_CHANNELS)
    .map(
      ([channelId, items]) =>
        [channelId, items[0]?.channel ?? "", selectDigestItemsByBudget(items)] as const,
    );

  const summaries = (
    await mapWithConcurrency(
      groups,
      CHANNEL_CONCURRENCY,
      async ([channelId, channel, items]) =>
        summarizeChannel(kind, channelId, channel, items),
    )
  ).filter((s): s is ChannelSummary => s !== null);

  if (summaries.length === 0) {
    return { digest: null, reason: "llm_failed", detail: "所有频道的摘要都失败了" };
  }

  // 每个频道单独存一份 —— 页面按用户的订阅组装。
  // 先读旧确认：盘中汇总的变化决定模拟盘从哪儿开始重放（#53），
  // 只有在写入之前读，比较才有意义。
  const previousByChannel = new Map<
    string,
    { confirmedIds: readonly string[]; noiseIds: readonly string[] }
  >();
  if (kind === "intraday") {
    const previousRows = await prisma.systemSettings.findMany({
      where: {
        key: { in: summaries.map((summary) => channelDigestKey(kind, summary.channel)) },
      },
      select: { value: true },
    });
    for (const row of previousRows) {
      try {
        const record = JSON.parse(row.value) as {
          channelId?: unknown;
          channel?: unknown;
          confirmedIds?: unknown;
          noiseIds?: unknown;
        };
        const id =
          typeof record.channelId === "string" && record.channelId
            ? record.channelId
            : typeof record.channel === "string"
              ? (summaries.find((summary) => summary.channel === record.channel)?.channelId ?? null)
              : null;
        if (!id) continue;
        previousByChannel.set(id, {
          confirmedIds: Array.isArray(record.confirmedIds)
            ? record.confirmedIds.filter((value): value is string => typeof value === "string")
            : [],
          noiseIds: Array.isArray(record.noiseIds)
            ? record.noiseIds.filter((value): value is string => typeof value === "string")
            : [],
        });
      } catch {
        // 坏行当作没有旧记录：该频道的全部确认都算变化。
      }
    }
  }
  for (const summary of summaries) {
    const key = channelDigestKey(kind, summary.channel);
    const payload = {
      channelId: summary.channelId,
      channel: summary.channel,
      summary: summary.summary,
      points: summary.points,
      confirmedIds: summary.confirmedIds,
      noiseIds: summary.noiseIds,
      model: summary.model,
      sourceCount: summary.sourceCount,
      updatedAt: new Date().toISOString(),
      sessionDate,
    };
    await prisma.systemSettings.upsert({
      where: { key },
      update: { value: JSON.stringify(payload), description: `${kind} 单频道汇总` },
      create: { key, value: JSON.stringify(payload), description: `${kind} 单频道汇总` },
    });
  }

  // 这一场完全没有动静的频道，旧记录删掉 ——
  // 否则它们会带着前几天的要点继续出现在汇总里。
  //
  // 注意：按**有动静的频道**来删，不是按「摘要成功的频道」。
  // 某个频道这一轮的摘要调用失败了（超时/限流），它的旧记录要留着 ——
  // 2026-11-19 就因为按成功集合删，导致大成路在 10:30 的汇总里还有，
  // 11:30 那轮摘要失败就被抹掉了，用户眼睁睁看着频道从汇总里消失。
  // byChannel is keyed by stable channelId; the storage key still uses the
  // display name, so translate before pruning.
  await pruneStaleChannelDigests(
    kind,
    Array.from(byChannel.values()).map((items) => items[0]?.channel ?? "").filter(Boolean),
  );

  const merged = await mergeSummaries(kind, summaries);

  const confirmedIds = summaries.flatMap((s) => s.confirmedIds);
  const noiseIds = summaries.flatMap((s) => s.noiseIds);

  const digest: ChannelDigest = {
    kind,
    updatedAt: new Date().toISOString(),
    headline: merged.headline,
    points: merged.points,
    confirmedIds: Array.from(new Set(confirmedIds)),
    noiseIds: Array.from(new Set(noiseIds)),
    sourceCount: summaries.reduce((sum, summary) => sum + summary.sourceCount, 0),
    // 各频道用的模型可能不一样（模型池轮换），取第一个当代表
    model: summaries[0]?.model ?? null,
  };

  const key = SETTING_KEYS[kind];
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(digest), description: `${kind} 汇总` },
    create: { key, value: JSON.stringify(digest), description: `${kind} 汇总` },
  });

  // Only the intraday digest gates paper fills (#53). When confirmations
  // change, replay the channel from the earliest candidate whose verdict
  // moved, instead of the full window. Plan digests never reach the desk.
  if (kind === "intraday") {
    await enqueuePaperReplayForDigestChanges({
      summaries,
      previousByChannel,
      candidates,
    });
  }
  return { digest };
}

export interface DigestVerdictSnapshot {
  confirmedIds: readonly string[];
  noiseIds: readonly string[];
}

export interface DigestVerdictDiff {
  /**
   * IDs that were newly added to either verdict set, or whose verdict moved
   * between confirmed and noise. A membership-only diff misses the latter:
   * the ID exists in both old and new unions, so it looks unchanged.
   */
  changed: string[];
  /** IDs that disappeared from both verdict sets entirely. */
  removed: string[];
}

/**
 * Compare two channel digests by verdict, not by union membership.
 *
 * `changed` contains both genuinely new IDs and noise <-> confirmed flips.
 * `removed` only contains IDs that are absent from both next verdict sets.
 * The two result sets are disjoint.
 */
export function diffDigestVerdicts(
  previous: DigestVerdictSnapshot | null | undefined,
  next: DigestVerdictSnapshot,
): DigestVerdictDiff {
  const prevConfirmed = new Set(previous?.confirmedIds ?? []);
  const prevNoise = new Set(previous?.noiseIds ?? []);
  const nextConfirmed = new Set(next.confirmedIds);
  const nextNoise = new Set(next.noiseIds);

  const changed = new Set<string>();
  for (const id of nextConfirmed) {
    if (!prevConfirmed.has(id)) changed.add(id);
  }
  for (const id of nextNoise) {
    if (!prevNoise.has(id)) changed.add(id);
  }

  const removed = new Set<string>();
  for (const id of prevConfirmed) {
    if (!nextConfirmed.has(id) && !nextNoise.has(id)) removed.add(id);
  }
  for (const id of prevNoise) {
    if (!nextConfirmed.has(id) && !nextNoise.has(id)) removed.add(id);
  }

  return { changed: [...changed], removed: [...removed] };
}

export interface DigestReplayPlan {
  changed: string[];
  removedInSession: string[];
  /** Earliest changed in-session anchor, or null when no bounded replay is needed. */
  affectedFrom: Date | null;
}

/**
 * Turn a verdict diff into a bounded replay boundary.
 *
 * A removed verdict only counts when the message is still part of the current
 * session's candidates. A message that dropped out merely because the digest
 * rolled over to a new trading day is not a revoked verdict and must not
 * enqueue a replay or force a full rebuild.
 */
export function planDigestReplay(
  previous: DigestVerdictSnapshot | null | undefined,
  next: DigestVerdictSnapshot,
  anchorById: ReadonlyMap<string, string>,
): DigestReplayPlan {
  const diff = diffDigestVerdicts(previous, next);
  const removedInSession = diff.removed.filter((id) => anchorById.has(id));
  const relevant = [...diff.changed, ...removedInSession];
  const anchors = relevant
    .map((id) => anchorById.get(id))
    .filter((iso): iso is string => Boolean(iso))
    .map((iso) => new Date(iso))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());

  return {
    changed: diff.changed,
    removedInSession,
    affectedFrom: anchors[0] ?? null,
  };
}

interface DigestReplayInput {
  summaries: ChannelSummary[];
  previousByChannel: Map<string, DigestVerdictSnapshot>;
  candidates: DigestCandidate[];
}

/**
 * Queue one bounded suffix replay per channel whose digest verdict moved.
 * `affectedFrom` is the ingest anchor of the oldest changed candidate; an
 * unanchorable ID can only be a cross-day rollover, which does not touch the
 * desk.
 */
async function enqueuePaperReplayForDigestChanges(input: DigestReplayInput): Promise<void> {
  if (input.summaries.length === 0) return;
  const anchorById = new Map<string, string>();
  for (const candidate of input.candidates) {
    if (candidate.createdAt) anchorById.set(candidate.id, candidate.createdAt);
  }

  const channels = await prisma.channel.findMany({
    where: { id: { in: input.summaries.map((summary) => summary.channelId) } },
    select: { id: true, signalContextVersion: true, signalsEnabled: true },
  });
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));

  for (const summary of input.summaries) {
    const previous = input.previousByChannel.get(summary.channelId);
    const replay = planDigestReplay(previous, summary, anchorById);
    if (!replay.affectedFrom) continue;

    const channel = channelById.get(summary.channelId);
    if (!channel || !channel.signalsEnabled) continue;

    await enqueuePaperRebuild(prisma, {
      channelId: channel.id,
      signalContextVersion: channel.signalContextVersion,
      needsClassification: false,
      reason: `digest-confirmation:${summary.channelId}`,
      affectedFrom: replay.affectedFrom,
    });
  }
}

/**
 * 盘前计划汇总：一天三次。
 *
 * 真实调度见 /etc/cron.d/msgflow-cron：
 *   `0 0 * * *`   凌晨 0 点（收盘后到 0 点的内容）
 *   `0 8 * * *`   早上 8:00（覆盖 0 点到 8 点发布的早间计划）
 *   `30 9 * * *`  早上 9:30（收口到集合竞价尾声，覆盖 08:00-09:30）
 * 三次是同一场的递进覆盖面：每次把窗口内全部内容重算一遍并覆盖旧记录，
 * 所以 0 点那轮不全会由 08:00 和 09:30 补齐，最终以 09:30 为准。
 */
export async function refreshPlanDigest(now = new Date()): Promise<DigestResult> {
  // 盘前计划的汇总只在该跑的时间跑：收盘后到次日开盘前。
  // 盘中（09:25-15:00）各群聊的是当天，那属于盘中交易。
  if (!inPlanWindow(now)) {
    return { digest: null, reason: "outside_window", detail: "不是盘前计划时段" };
  }
  // 汇总要覆盖**整个时段** —— 当天早些时候的信号也得进汇总，
  // 不能只看每个频道最新的十几条（页面上的限制对汇总不适用）。
  const result = await getPlanMessages(null, false, now, {
    perChannelLimit: PLAN_DIGEST_LIMIT,
    maxCandidates: PLAN_DIGEST_MAX,
  });
  const candidates: DigestCandidate[] = result.groups.flatMap((group) =>
    group.messages.map((message) => ({
      id: message.id,
      channelId: group.channelId,
      channel: message.channelName,
      // 消息时间是 UTC ISO；直接 slice(11, 16) 会早 8 小时，模型看到的时刻全错。
      time: beijingTimeLabel(new Date(message.createdAt)),
      content: message.content,
    })),
  );
  // 这一场 = 计划窗口终点那天（收盘后到次日开盘前发的，为下一场准备）
  return refreshDigest(
    "plan",
    candidates,
    beijingDateLabel(new Date(result.windowEnd)),
  );
}

/**
 * 盘中交易汇总：交易时段每小时一次（半点触发）。
 *
 * force = true 时无视时段限制 —— 收盘归档前要把这一场补齐，
 * 那时候已经过了 15:00，但窗口仍然是今天这一场（09:25–15:00）。
 */
export async function refreshIntradayDigest(
  now = new Date(),
  opts: { force?: boolean } = {},
): Promise<DigestResult> {
  // 盘中交易的汇总只在 09:25-15:00 跑。
  // 收盘后到开盘前那段时间，属于盘前计划，不该在这里做汇总。
  if (!opts.force && !inIntradayWindow(now)) {
    return { digest: null, reason: "outside_window", detail: "不是盘中交易时段" };
  }
  // 同上：覆盖当天整个交易时段，而不是每个频道最新的十几条
  const result = await getIntradaySignals(null, false, now, {
    perChannelLimit: INTRADAY_DIGEST_LIMIT,
    maxCandidates: INTRADAY_DIGEST_MAX,
  });
  if (result.totalSignals === 0) return { digest: null, reason: "no_source" };

  const candidates: DigestCandidate[] = result.channels.flatMap((channel) =>
    [...channel.buys, ...channel.sells].map((signal) => ({
      id: signal.id,
      channelId: channel.channelId,
      channel: channel.name,
      time: signal.timeLabel,
      createdAt: signal.createdAt,
      content: signal.content,
    })),
  );
  // 这一场 = 盘中窗口终点那天
  return refreshDigest("intraday", candidates, result.date);
}

export interface SessionDigestRecords {
  sessionDate: string;
  records: ChannelDigestRecord[];
  headline: string | null;
}

/**
 * The per-channel summaries of one finished session, computed without writing
 * the live snapshot.
 *
 * The live snapshot only holds the session that is currently on screen, so a
 * backfilled session has no rows left to embed. Regenerating them is the only
 * way to give that session its summary - and writing the result back into the
 * live snapshot would put an old session on the live page, which is exactly
 * what the session-scoped snapshot exists to prevent.
 */
export async function computeIntradayDigestRecords(
  tradingDate: string,
): Promise<SessionDigestRecords | null> {
  const result = await getIntradaySignalsForTradingDate(tradingDate, {
    perChannelLimit: INTRADAY_DIGEST_LIMIT,
    maxCandidates: INTRADAY_DIGEST_MAX,
  });
  if (result.totalSignals === 0) return null;

  const candidates: DigestCandidate[] = result.channels.flatMap((channel) =>
    [...channel.buys, ...channel.sells].map((signal) => ({
      id: signal.id,
      channelId: channel.channelId,
      channel: channel.name,
      time: signal.timeLabel,
      createdAt: signal.createdAt,
      content: signal.content,
    })),
  );
  if (candidates.length === 0) return null;

  const byChannel = new Map<string, DigestCandidate[]>();
  for (const item of candidates) {
    const list = byChannel.get(item.channelId) ?? [];
    list.push(item);
    byChannel.set(item.channelId, list);
  }
  const groups = Array.from(byChannel.entries())
    .slice(0, MAX_CHANNELS)
    .map(
      ([channelId, items]) =>
        [channelId, items[0]?.channel ?? "", selectDigestItemsByBudget(items)] as const,
    );

  const summaries = (
    await mapWithConcurrency(
      groups,
      CHANNEL_CONCURRENCY,
      async ([channelId, channel, items]) =>
        summarizeChannel("intraday", channelId, channel, items),
    )
  ).filter((summary): summary is ChannelSummary => summary !== null);
  if (summaries.length === 0) return null;

  const merged = await mergeSummaries("intraday", summaries);
  const updatedAt = new Date().toISOString();
  const records = buildChannelDigestRecords(summaries, updatedAt, tradingDate);
  return { sessionDate: tradingDate, records, headline: merged.headline || null };
}

export async function readDigest(kind: DigestKind): Promise<ChannelDigest | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key: SETTING_KEYS[kind] },
    select: { value: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as ChannelDigest;
  } catch {
    return null;
  }
}

export interface ChannelDigestRecord {
  channel: string;
  summary: string;
  points: string[];
  confirmedIds: string[];
  noiseIds: string[];
  model: string;
  /** 实际送入模型的原始消息条数；旧记录缺失时为 null（未统计） */
  sourceCount?: number | null;
  updatedAt: string;
  /**
   * 这一份覆盖的是哪一场（交易日 YYYY-MM-DD）。
   *
   * 用来判断它是不是上一场的陈货 —— 频道今天有动静、但这一轮
   * 它的摘要调用失败时，它那份记录还留着（不能把频道从汇总里抹掉），
   * 但如果它是昨天的，就不该拿今天的汇总里显示。
   */
  sessionDate?: string | null;
}

/**
 * 每个频道在汇总里最多带几条要点。
 *
 * 单频道的摘要最多 5 条（提示词里限死的）—— 页面要**全展示**，
 * 截掉的就是用户没看到的信息。
 */
const POINTS_PER_CHANNEL = 5;

/**
 * 按用户订阅的频道组装汇总。
 *
 * 频道是付费内容 —— 汇总里也不能出现用户没订阅的频道。
 * 每个频道的摘要单独存着，这里按订阅取出来拼成一份。
 */
/**
 * 把「每频道一份」的记录组装成一份汇总。
 *
 * 实时（readDigestForUser）和归档（readArchivedIntradayDigestFor）走同一套，
 * 这样「盘中看到的」和「第二天早上回看的」是同一个口径。
 */
export function assembleDigestFromRecords(
  kind: DigestKind,
  records: ChannelDigestRecord[],
  options: { headline?: string | null; updatedAt?: string | null } = {},
): ChannelDigest | null {
  if (records.length === 0) return null;

  // 要点最多的频道当代表（它的基调最能代表这一批）
  const lead = records.slice().sort((a, b) => b.points.length - a.points.length)[0];
  // 每个频道的要点全带上，但**频道一个都不能少** ——
  // 以前这里一刀切 12 条，频道一多，后面的频道整段消失，
  // 页面上就少了几个频道的动静。
  const points = records.flatMap((record) =>
    record.points
      .slice(0, POINTS_PER_CHANNEL)
      .map((point) => `${record.channel}｜${point}`),
  );
  const confirmedIds = records.flatMap((record) => record.confirmedIds);
  const noiseIds = records.flatMap((record) => record.noiseIds);
  const updatedAt =
    options.updatedAt ??
    records
      .map((record) => record.updatedAt)
      .sort()
      .at(-1) ??
    new Date().toISOString();

  return {
    kind,
    updatedAt,
    headline: options.headline || lead.summary,
    points,
    confirmedIds: Array.from(new Set(confirmedIds)),
    noiseIds: Array.from(new Set(noiseIds)),
    sourceCount: records.every((record) => typeof record.sourceCount === "number")
      ? records.reduce((sum, record) => sum + (record.sourceCount ?? 0), 0)
      : null,
    model: lead.model,
  };
}

/**
 * 每频道的汇总记录全量（归档用）。
 *
 * 归档存的是**全局**的每频道记录，读的时候再按订阅过滤 ——
 * 频道内容是按订阅卖的。
 */
export async function readChannelDigestSnapshot(
  kind: DigestKind,
  sessionDate?: string | null,
): Promise<{
  updatedAt: string;
  headline: string | null;
  channels: Record<string, ChannelDigestRecord>;
} | null> {
  const prefix = `${CHANNEL_KEY_PREFIX}:${kind}:`;
  const rows = await prisma.systemSettings.findMany({
    where: { key: { startsWith: prefix } },
    select: { key: true, value: true },
  });
  if (rows.length === 0) return null;

  const channels: Record<string, ChannelDigestRecord> = {};
  for (const row of rows) {
    try {
      const record = JSON.parse(row.value) as ChannelDigestRecord;
      if (!record?.channel) continue;
      if (sessionDate && record.sessionDate !== sessionDate) continue;
      channels[record.channel] = record;
    } catch {
      // 跳过坏行
    }
  }
  if (Object.keys(channels).length === 0) return null;

  // A merged digest has no sessionDate. When archiving a specific session,
  // reading it would leak a previous/next session headline and timestamp.
  const merged = sessionDate ? null : await readDigest(kind);
  const updatedAt =
    merged?.updatedAt ??
    Object.values(channels)
      .map((record) => record.updatedAt)
      .sort()
      .at(-1) ??
    new Date().toISOString();
  return { updatedAt, headline: merged?.headline ?? null, channels };
}

/**
 * 按用户订阅组装汇总。
 *
 * sessionDate 传了就只取「这一场」的记录 ——
 * 某频道这一轮摘要失败时它那份还留着（不能把频道从汇总里抹掉），
 * 但如果是上一场的陈货，就不该混进这一场的汇总。
 */
export async function readDigestForUser(
  kind: DigestKind,
  userId: string,
  isVip: boolean,
  sessionDate?: string | null,
): Promise<ChannelDigest | null> {
  const names = await getVisibleChannelNames(userId, isVip);
  if (!names || names.size === 0) return null;

  const keys = Array.from(names).map((name) => channelDigestKey(kind, name));
  const rows = await prisma.systemSettings.findMany({
    where: { key: { in: keys } },
    select: { key: true, value: true },
  });
  if (rows.length === 0) return null;

  const records: ChannelDigestRecord[] = [];
  for (const row of rows) {
    try {
      const record = JSON.parse(row.value) as ChannelDigestRecord;
      // 传了 sessionDate 就**严格**只取这一场。
      //
      // 以前是「老记录没有 sessionDate 就先留着，靠清理逻辑兜底」。
      // 问题是清理逻辑只在**下一轮汇总写成功**时才跑，而 09:25-09:30
      // 那半小时还没有任何一轮汇总 —— 只要库里有一条缺期戳的旧记录，
      // 它就会被当成这一场的内容显示出来。缺期戳本身就是坏数据，
      // 宁可少显示一个频道，也不能把上一场的结论冒充这一场。
      records.push(record);
    } catch {
      // 跳过坏行
    }
  }
  // 严格期次过滤：缺 sessionDate 的旧记录一律剔除，宁可少一个频道，
  // 也不能把上一场的结论冒充这一场（09:25-09:30 尚无新汇总时尤其致命）。
  return assembleDigestFromRecords(kind, filterDigestRecordsForSession(records, sessionDate));
}
