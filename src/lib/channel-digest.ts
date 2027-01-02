import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import type { CallLLMOptions, LLMResult } from "@/lib/llm";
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
import { recordChannelDigestFailures } from "@/lib/channel-digest-gaps";
import { beijingDateLabel, beijingTimeLabel, inIntradayWindow, inPlanWindow } from "@/lib/session-window";
import {
  findTradeActionHits,
  hasPlanIntentBefore,
  isConditionalTradeClause,
  isQuestionClauseAt,
  prepareSignalText,
  tradeClauseRangeAt,
  detectSpeakerHint,
} from "@/lib/trading-signal";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";
import { findStocksInText } from "@/lib/stock-names";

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
/**
 * 单次频道汇总调用的超时（毫秒）。
 *
 * 以前是 90 秒。14:30 轮一个频道 3 次重试 × 90 秒 = 270 秒，整轮跑了 320 秒，
 * 超过路由 maxDuration=300 秒的风险边界。降到 60 秒：生产实测一次频道判定
 * 正常在 1~15 秒，60 秒已经远超正常长尾；超时说明上游卡住，早失败早回落。
 */
const CHANNEL_CALL_TIMEOUT_MS = 60_000;
/** 补问调用的超时（毫秒）：补问只判 id，不写要点，输出短得多。 */
const FOLLOWUP_CALL_TIMEOUT_MS = 45_000;
/**
 * 单频道一次汇总最多分几批（每批 PER_CHANNEL_CHAR_BUDGET 字符）。
 *
 * 旧逻辑超预算时只保留最新的一段，早盘候选被静默截断。现在按预算分批、每批都判定，
 * 分批数必须封顶 —— 否则一个刷屏频道能把一次汇总变成几十次 LLM 调用。
 * 6 批 = 36 万字符，单条按 2000 字封顶算约等于 180 条满长消息，远超任何真实频道。
 * 超出的部分进 overflow，不会被静默丢掉：调用方把它记成可见的失败。
 */
export const MAX_BATCHES_PER_CHANNEL = 6;
/**
 * 单频道一批判定的最多尝试次数（= 1 次首调 + 最多 2 次重试）。
 *
 * LLM 报错、输出截断、JSON 解析失败都算一次失败；重试沿用 callLLM 自身的备用模型机制。
 */
export const CHANNEL_SUMMARY_MAX_ATTEMPTS = 3;
/** 补问一批最多送多少条 id。 */
export const FOLLOWUP_BATCH_SIZE = 30;
/** 每频道最多补问几次（只补一轮）。 */
export const FOLLOWUP_MAX_CALLS = 3;
/** 补问不重试：补问失败就保持 unreviewed（队列里可见），不再堆调用量。 */
export const FOLLOWUP_MAX_ATTEMPTS = 1;
/** 单频道要点上限（提示词里就是 5 条）。 */
const CHANNEL_POINTS_LIMIT = 5;
/**
 * 一次汇总里**主批次**（每频道首轮判定）的时间预算。
 *
 * 到点之后不再发起新的**主批次**调用，剩下的频道记成 deadline_exceeded 失败，
 * 而不是让整个请求超时。
 */
export const DIGEST_RUN_BUDGET_MS = 150_000;
/**
 * 补问的独立预算（#140）。
 *
 * 以前补问和主批次共用同一个 deadline：整轮预算被主批次吃光后，补问连一次调用
 * 都发不出去，直接记 deadline_exceeded —— 13:30 / 14:30 两轮就是这样「整批频道 +
 * 补问一起超时」。现在补问在主批次预算之外**另有一份预算**，保证它至少有机会
 * 把遗漏的 id 判一遍；补问的截止点 = 主批次截止点 + 本预算。
 */
export const DIGEST_FOLLOWUP_EXTRA_BUDGET_MS = 90_000;
/**
 * 第二轮仲裁（疑难子集）的独立预算（#155）。
 *
 * 与补问同样的思路：第二轮在补问截止点之后**另有一份预算**，保证疑难子集至少有机会
 * 被再判一遍。第二轮失败的条目一律保持 unsure（进待确认队列），不会因为预算不够而
 * 被悄悄判成 confirmed。
 *
 * 归档路径（channel-archive）显式传 arbitrationExtraMs=0 —— 那里两个 pass 的预算已经
 * 贴着路由 maxDuration 排过（110+50 / 70+40，合计 270 秒 < 290 秒），第二轮只在补问
 * 预算的剩余时间里跑，不额外加时间。
 */
export const DIGEST_ARBITRATION_EXTRA_BUDGET_MS = 45_000;
/**
 * 整轮（主批次 + 补问 + 第二轮仲裁）的硬上限
 * = DIGEST_RUN_BUDGET_MS + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS + DIGEST_ARBITRATION_EXTRA_BUDGET_MS。
 *
 * 路由 maxDuration=300 秒。这个值保证即使三段预算全部用满，整轮也在 290 秒内结束，
 * 给写库、合并摘要、重放入队留出余量。单测断言这个等式成立。
 */
export const DIGEST_TOTAL_BUDGET_MS =
  DIGEST_RUN_BUDGET_MS + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS + DIGEST_ARBITRATION_EXTRA_BUDGET_MS;
/** 每频道最多发几次第二轮仲裁调用。 */
export const ARBITRATION_MAX_CALLS = 2;
/** 第二轮一批最多送多少条。 */
export const ARBITRATION_BATCH_SIZE = 30;
/** 第二轮不重试：失败就保持 unsure（进待确认队列），不再堆调用量。 */
export const ARBITRATION_MAX_ATTEMPTS = 1;
/** 第二轮单次调用的超时（毫秒）。 */
export const ARBITRATION_CALL_TIMEOUT_MS = 45_000;
/** 整轮所有频道合计最多发多少次第二轮调用（成本上限，跨频道共享）。 */
export const ARBITRATION_MAX_TOTAL_CALLS = 24;

/**
 * 第二轮仲裁的开关（#157）：**默认关闭**。
 *
 * 三变体对比（E:\msgflow\_diag\two_stage_r3\variants_r3\REPORT_variants.md）里第二轮每一项都更差：
 * 泄漏条数与只用首轮相同、召回低 4 个点、待确认队列更多。owner 决定关掉第二轮、只保留提示词修正。
 *
 * 代码与单测原样保留，方便以后再开；生产是否发第二轮**只认环境变量**
 * `DIGEST_SECOND_STAGE_ENABLED`（1 / true / on / yes 视为开，其余一律关）。
 * 不设这个变量 = 关。
 */
export const SECOND_STAGE_ENV_KEY = "DIGEST_SECOND_STAGE_ENABLED";

export function isSecondStageEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  const raw = (env[SECOND_STAGE_ENV_KEY] ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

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
  /**
   * 规则层对这条消息的机械判定摘要（只作参考，不替代模型判断）。
   *
   * 只有盘中候选会带：盘前计划提示词不看它，行为不变。
   */
  ruleHint?: string;
  /**
   * #157 发言人身份参考（只作参考，不替代模型判断）。
   *
   * 只有盘中候选会带：盘前计划不进模拟盘，行为不变。
   */
  speakerHint?: "owner" | "member" | "unknown" | "no_header";
  /** 识别到的原始发言人标签（无头消息为 null）。 */
  speakerLabel?: string | null;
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

/** 一条消息进 prompt 后占多少字符：正文按 ITEM_CLIP 截断 + id/时间/频道名的固定开销。 */
export function estimateDigestItemCost(item: DigestCandidate): number {
  return Math.min(item.content.length, ITEM_CLIP) + 64;
}

export interface DigestBatches {
  batches: DigestCandidate[][];
  /** 超过 maxBatches 上限、没能送进模型的消息（保持时间正序）。 */
  overflow: DigestCandidate[];
}

/**
 * 按字符预算把一个频道的候选切成若干批，**一条都不丢**。
 *
 * 旧的 selectDigestItemsByBudget 超预算时只保留最新的一段（早盘候选被静默截断）；
 * 现在按预算顺序分批，每批单独判定，最后由 mergeChannelVerdicts 合并判定集合。
 * 批数封顶（默认 MAX_BATCHES_PER_CHANNEL），超出的进 overflow —— 调用方必须把它
 * 记成可见的未评审/失败，而不是当成「没发生」。
 */
export function splitDigestItemsIntoBatches(
  items: readonly DigestCandidate[],
  charBudget: number = PER_CHANNEL_CHAR_BUDGET,
  maxBatches: number = MAX_BATCHES_PER_CHANNEL,
): DigestBatches {
  const batches: DigestCandidate[][] = [];
  let current: DigestCandidate[] = [];
  let used = 0;
  for (const item of items) {
    const cost = estimateDigestItemCost(item);
    // 至少留一条：单条就超预算时也要送进去，不能整批为空。
    if (current.length > 0 && used + cost > charBudget) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += cost;
  }
  if (current.length > 0) batches.push(current);

  const limit = Math.max(1, Math.floor(maxBatches));
  if (batches.length <= limit) return { batches, overflow: [] };
  return {
    batches: batches.slice(0, limit),
    overflow: batches.slice(limit).flat(),
  };
}

/** 补问的分块：条数和字符预算同时封顶（单条 2000 字封顶，30 条就可能超 6 万字符）。 */
export function chunkItemsForFollowup(
  items: readonly DigestCandidate[],
  maxItems: number = FOLLOWUP_BATCH_SIZE,
  charBudget: number = PER_CHANNEL_CHAR_BUDGET,
): DigestCandidate[][] {
  const chunks: DigestCandidate[][] = [];
  let current: DigestCandidate[] = [];
  let used = 0;
  const itemLimit = Math.max(1, Math.floor(maxItems));
  for (const item of items) {
    const cost = estimateDigestItemCost(item);
    if (current.length > 0 && (current.length >= itemLimit || used + cost > charBudget)) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += cost;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export interface DigestVerdictSets {
  confirmedIds: string[];
  noiseIds: string[];
  /**
   * 模型明确表态「判断不了」的 id。
   *
   * 它们既不进 confirmed 也不进 noise —— 在模拟盘眼里就是 unreviewed，
   * 会出现在 /admin/paper-candidates 的待确认队列里由人判断。
   * 加这个数组是为了让「必须逐条表态」和「不许瞎猜」同时成立：
   * 模型不能因为要凑覆盖率就把含糊的消息判成 confirmed。
   */
  unsureIds: string[];
}

/**
 * 合并多批判定（并集去重）。
 *
 * 冲突规则（唯一一条，全链路一致）：**confirmed > noise > unsure**。
 * 同一个 id 被不同批次给出不同结论时，按这个优先级取一个：
 *   - 任何一批判成 confirmed，最终就是 confirmed（分批/补问不会把已确认的信号翻成噪音）；
 *   - 没有任何一批判成 confirmed、但有批次判成 noise，最终是 noise；
 *   - 只有 unsure 的，最终留在 unsure（= unreviewed，进待确认队列）。
 * 模拟盘仍然只认 confirmedIds，decidePaperEligibility 的语义没有变化。
 */
export function mergeChannelVerdicts(
  parts: readonly DigestVerdictSets[],
  allowedIds?: ReadonlySet<string>,
): DigestVerdictSets {
  const confirmed = new Set<string>();
  const noise = new Set<string>();
  const unsure = new Set<string>();
  for (const part of parts) {
    for (const id of part.confirmedIds) {
      if (allowedIds && !allowedIds.has(id)) continue;
      confirmed.add(id);
    }
    for (const id of part.noiseIds) {
      if (allowedIds && !allowedIds.has(id)) continue;
      noise.add(id);
    }
    for (const id of part.unsureIds ?? []) {
      if (allowedIds && !allowedIds.has(id)) continue;
      unsure.add(id);
    }
  }
  for (const id of confirmed) {
    noise.delete(id);
    unsure.delete(id);
  }
  for (const id of noise) unsure.delete(id);
  return { confirmedIds: [...confirmed], noiseIds: [...noise], unsureIds: [...unsure] };
}

/** 模型完全没表态的 id（三个数组里都没有）—— 这些才值得补问，保持输入顺序。 */
export function missingVerdictIds(
  ids: readonly string[],
  verdict: DigestVerdictSets,
): string[] {
  const declared = new Set([
    ...verdict.confirmedIds,
    ...verdict.noiseIds,
    ...verdict.unsureIds ?? [],
  ]);
  return ids.filter((id) => !declared.has(id));
}

/**
 * 最终仍然没有任何结论的 id（模型说 unsure，或者补问后仍没表态）。
 *
 * 它们在模拟盘眼里就是 unreviewed —— 不伪造结论，只保证「看得见」。
 */
export function unreviewedVerdictIds(
  ids: readonly string[],
  verdict: DigestVerdictSets,
): string[] {
  const judged = new Set([...verdict.confirmedIds, ...verdict.noiseIds]);
  return ids.filter((id) => !judged.has(id));
}

/**
 * 确认层自己能不能从正文里解析出具体个股（#155 疑难子集的代理指标）。
 *
 * 用仓库词典 `findStocksInText` 做代理 —— 与真值集评测（REPORT_goldset_eval_v1.md）
 * 完全同一个口径：`findStocksInText(content, channelName)` 命中 0 只就算「解析不出」。
 * 解析不出来不等于模型判错，只是这类 confirmed 更需要第二轮复核。
 * 抛错时按「解析不出」处理（保守方向：进疑难子集，不会因此放宽）。
 */
export function hasResolvableStockInText(content: string, channel?: string | null): boolean {
  if (!content) return false;
  try {
    return findStocksInText(content, channel ?? undefined).length > 0;
  } catch {
    return false;
  }
}

export interface ArbitrationCandidate {
  id: string;
  /** 为什么进了疑难子集。 */
  reasons: string[];
}

/**
 * 疑难子集（#155）= 首轮 unsure 或未表态 + 首轮 confirmed 但确认层自己解析不出具体个股。
 *
 * **故意不用「首轮与规则层矛盾」**：真值集 193 条里这个条件只覆盖 1 条（覆盖≈0）。
 * 只对疑难子集发第二轮；非疑难子集沿用首轮判定。
 */
export function selectArbitrationCandidates(
  items: readonly DigestCandidate[],
  verdict: DigestVerdictSets,
): ArbitrationCandidate[] {
  const confirmed = new Set(verdict.confirmedIds);
  const noise = new Set(verdict.noiseIds);
  const unsure = new Set(verdict.unsureIds ?? []);
  const out: ArbitrationCandidate[] = [];
  for (const item of items) {
    const reasons: string[] = [];
    if (unsure.has(item.id)) {
      reasons.push("stage1_unsure");
    } else if (!confirmed.has(item.id) && !noise.has(item.id)) {
      reasons.push("stage1_unstated");
    }
    if (confirmed.has(item.id) && !hasResolvableStockInText(item.content, item.channel)) {
      reasons.push("stage1_confirmed_without_resolvable_stock");
    }
    if (reasons.length > 0) out.push({ id: item.id, reasons });
  }
  return out;
}

/**
 * R3 合并规则（#155）：**疑难子集里只有两轮都 confirmed 才 confirmed**。
 *
 * 其余一律 unsure（进待确认队列）：首轮 unsure / 未表态、两轮不一致、第二轮仍 unsure、
 * 第二轮失败或没表态 —— 都不许留在 confirmed，也**不许**因为第二轮判 noise 就落成 noise
 * （那会绕过待确认队列）。非疑难子集沿用首轮判定，一个字都不改。
 */
export function applyTwoStageVerdicts(
  firstRound: DigestVerdictSets,
  secondRound: DigestVerdictSets,
  hardIds: readonly string[],
): DigestVerdictSets {
  const hard = new Set(hardIds);
  const second = mergeChannelVerdicts([secondRound], hard);
  const firstConfirmed = new Set(firstRound.confirmedIds);
  const secondConfirmed = new Set(second.confirmedIds);

  const confirmed = new Set<string>();
  const noise = new Set<string>();
  const unsure = new Set<string>();
  for (const id of firstRound.confirmedIds) if (!hard.has(id)) confirmed.add(id);
  for (const id of firstRound.noiseIds) if (!hard.has(id)) noise.add(id);
  for (const id of firstRound.unsureIds ?? []) if (!hard.has(id)) unsure.add(id);
  for (const id of hard) {
    if (firstConfirmed.has(id) && secondConfirmed.has(id)) confirmed.add(id);
    else unsure.add(id);
  }
  for (const id of confirmed) {
    noise.delete(id);
    unsure.delete(id);
  }
  for (const id of noise) unsure.delete(id);
  return { confirmedIds: [...confirmed], noiseIds: [...noise], unsureIds: [...unsure] };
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
  '{"summary":"这个频道的一句话基调","points":["要点1","要点2"],"confirmedIds":["确实是计划的消息id"],"noiseIds":["不算计划的消息id"],"unsureIds":["无法判断的消息id"]}',
  "points 最多 5 条，每条不超过 40 字。confirmedIds / noiseIds / unsureIds 只能来自输入里给出的 id，三者不要重叠。",
  "**判定标准从严**：只有明确说了打算买/卖/加/减/清仓、并且指向具体标的的消息才算 confirmedIds；",
  "讨论、寒暄、复述行情、假设、反驳、提问、引用或转述他人、纯情绪表达 —— 一律 noiseIds。",
  "**全覆盖硬性要求**：输入里的每一条 id 都必须出现在 confirmedIds、noiseIds、unsureIds 之一，一个都不能漏。",
  "实在判断不了是否构成明确计划的，放 unsureIds —— 不要猜，更不要为了凑覆盖率把含糊的消息判成 confirmedIds。",
  "**没有具体标的就不算计划**：消息里没有出现明确的股票名称或代码时，即使语气像是在说买卖，也一律放 noiseIds 或 unsureIds，绝不能进 confirmedIds。",
].join("\n");

/**
 * 盘中判定的**共用标准**（主流程与补问必须用同一套，不许放宽）。
 *
 * 2026-12-31 生产只读核对（40 条 confirmed 逐条判读）发现两类误判：
 *   1) 计划/意图/命令语气被当成已成交 —— 帝凌枫「之前买了科技的新能源基金这两次必须卖了科技买回去」；
 *   2) 劝他人或泛指的操作被当成本人交易 —— 财经安妮「目前格尔减仓过2次 天融信还是没动，但是仓位重的减哈」。
 * 三条新规则（计划/意图、劝他人、标的不是个股）补在这里，主流程和补问**共用同一个数组**，
 * 结构上不可能出现「补问比主流程松」。
 *
 * 盘前计划提示词**故意不改**：盘前计划本来就要识别「打算」，在那里加「计划不算」会把功能改坏。
 */
const INTRADAY_VERDICT_RULES = [
  "**判定标准从严**：只有明确说了买/卖/加/减/清仓、并且指向某个具体标的的消息才算 confirmedIds；",
  "只是复述、讨论、假设、反驳、提问、引用或转述他人、纯情绪表达 —— 一律 noiseIds。",
  "**计划/意图/命令不算已执行**：句子里出现「必须/一定/要/得/会/打算/准备/考虑/想/计划/等…再/明天/下次/回头」这类未来或命令式语气（例如「这两次必须卖了科技买回去」「必须卖」「打算卖」「准备卖」「要卖」「会卖」「考虑卖」「想买回去」），说的是「接下来该怎么做」，不是「已经成交」—— 即使带着具体股票名，也一律放 noiseIds 或 unsureIds，绝不能进 confirmedIds。命令式语气优先于句尾的「了」：「必须卖了」仍然是要求，不是成交。",
  "**劝别人操作不算本人交易**：只有句子里出现**明确指向他人或听众**的措辞才算劝别人 —— 「你/你们/大家/各位/仓位重的/重的/拿不住的/自己看着办/可以…的（可以减的、可以卖的）」，这类一律 noiseIds（例如「仓位重的减哈」「你减点」「大家减」「可以减」）。**句尾的建议语气词本身不是触发条件**：「吧」「哈」「减哈」这类语气词不说明动作指向谁，绝不能仅凭它们判 noiseIds。正例（判 confirmedIds）：「宇信出掉吧」—— 频道主对自己持仓的卖出，句尾的「吧」只是语气词，是本人已执行的交易动作。反例（判 noiseIds）：「目前格尔减仓过2次 天融信还是没动，但是仓位重的减哈」—— 「仓位重的」明确指向他人，是劝别人减仓，整条消息不算本人交易动作。只有明确是频道主自己已经做了（「我减了」「已减」「减了」「减仓了」「我卖了」「已清仓」）才算 confirmedIds。",
  "**标的不是个股就不算具体标的**：基金、ETF、板块、行业、方向、赛道、组合、指数（例如「新能源基金」「科技基金」「半导体板块」「AI方向」「我的组合」）都不是具体股票，按「没有具体标的」从严处理，放 noiseIds 或 unsureIds，绝不能进 confirmedIds；只有明确的个股名称或代码才算具体标的（名称确实对应某只上市个股的，例如「机器人」「太极股份」，仍算具体标的，不要误判成板块）。",
  "**没有具体标的就不算交易动作**：消息里没有出现明确的股票名称或代码时，即使语气像是在说买卖（比如「走了」「减一减」「落袋」），也一律放 noiseIds 或 unsureIds，绝不能进 confirmedIds。",
  "**唯一例外——本人已执行的整本清仓/空仓**：消息明确说的是频道主自己已经把全部持仓卖出（例如「我清仓了」「已清仓」「全部清仓」「今天全清了」「全卖了」「卖完了」「已空仓」「持仓全部清仓」「一键清仓」），即使没有出现任何股票名称或代码，也算交易动作，放 confirmedIds。但条件句（如果跌破就清仓）、未来计划（明天打算清仓）、提问（要不要清仓？）、劝别人操作（建议你清仓）、引用或转述他人（他说他清仓了）、否定（昨天没清仓）一律不算；没有标的的其它含糊表述（「走了」「减一减」「落袋」）仍按上一条从严处理，绝不放宽。",
  "**全覆盖硬性要求**：输入里的每一条 id 都必须出现在 confirmedIds、noiseIds、unsureIds 之一，一个都不能漏。",
  "实在判断不了是否构成明确交易动作的，放 unsureIds —— 不要猜，更不要为了凑覆盖率把含糊的消息判成 confirmedIds。",
  "**规则层参考提示只作参考**：输入里有些条目后面会跟一行「（规则层参考：…）」，那是规则层对这条消息的机械判定（是否条件句、是否计划语气、是否疑问句、规则层定位到的买卖动作词）。它**不替代你的判断**：与正文矛盾时以正文为准；提示可能误报，不要仅因为提示里出现「计划语气/条件句/疑问句」就直接判 noiseIds。",
  "**发言人身份只作参考**：输入里有些条目后面会跟一行「（发言人参考：…）」，那是规则层对这条消息发言人身份的参考（疑似频道主本人 / 疑似其他成员 / 无法确认）。它**不替代你的判断**：与正文矛盾时以正文为准。",
  "**疑似其他成员发言不算本人交易动作**：发言人参考提示为「疑似其他成员发言」时，这条消息一律放 noiseIds 或 unsureIds，绝不能进 confirmedIds。",
  "**发言人无法确认一律 unsure**：发言人参考提示为「无法确认」时，这条消息一律放 unsureIds（进待确认队列），绝不能进 confirmedIds，也不要因为它带股票名就破格。",
];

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
  '{"summary":"这个频道的一句话基调","points":["要点1","要点2"],"confirmedIds":["确实是交易动作的消息id"],"noiseIds":["不算交易动作的消息id"],"unsureIds":["无法判断的消息id"]}',
  "points 最多 5 条，每条不超过 40 字。confirmedIds / noiseIds / unsureIds 只能来自输入里给出的 id，三者不要重叠。",
  ...INTRADAY_VERDICT_RULES,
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

/**
 * 补问提示词：只送被遗漏的 id，要求逐条表态。
 *
 * 补问不写要点、不写 summary —— 它唯一的任务是把上一轮没表态的 id 判成 confirmed 或 noise。
 */
const PLAN_FOLLOWUP_PROMPT = [
  "你在补判一个 A 股内容平台「盘前计划」摘要里**上一轮完全没表态**的消息。",
  "下面这些消息全部来自同一个频道。",
  "判定标准和主流程**完全一样，不许放宽**：只有明确说了打算买/卖/加/减/清仓、并且指向具体标的的才算 confirmedIds；",
  "讨论、寒暄、复述行情、假设、反驳、提问、引用或转述他人、纯情绪表达一律 noiseIds。",
  "硬性要求：输入里的每一个 id 都必须出现在 confirmedIds、noiseIds、unsureIds 之一，不许遗漏，也不许输出输入里没有的 id。",
  "实在判断不了的放 unsureIds —— 不要猜，不要为了凑覆盖率把含糊的消息判成 confirmedIds。",
  "**没有具体标的就不算交易动作**：消息里没有出现明确的股票名称或代码时，即使语气像是在说买卖，也一律放 noiseIds 或 unsureIds，绝不能进 confirmedIds。",
  "只输出一个 JSON 对象：",
  '{"confirmedIds":["确实是计划的消息id"],"noiseIds":["不算计划的消息id"],"unsureIds":["无法判断的消息id"]}',
].join("\n");

const INTRADAY_FOLLOWUP_PROMPT = [
  "你在补判一个 A 股内容平台「盘中交易」摘要里**上一轮完全没表态**的消息。",
  "下面这些消息全部来自同一个频道，是交易时段内发出的、规则判定为买入/卖出的消息。",
  "判定标准和主流程**完全一样，不许放宽**（下面就是主流程那同一套规则）。",
  ...INTRADAY_VERDICT_RULES,
  "只输出一个 JSON 对象：",
  '{"confirmedIds":["确实是交易动作的消息id"],"noiseIds":["不算交易动作的消息id"],"unsureIds":["无法判断的消息id"]}',
].join("\n");

/**
 * 规则层对一条消息的机械判定摘要 —— **只作参考，不替代模型判断**。
 *
 * 确认层（盘中摘要）只看正文，模型判断不了「是不是本人已经执行」。规则层已经有
 * 条件句 / 计划语气 / 疑问句的判定（trading-signal.ts），这里把它们原样取出来
 * 拼成一行提示，交给模型参考：
 *   - 提示与正文矛盾时以正文为准（提示词里写明了这一点）；
 *   - 拿不到的东西**不猜**：subjectNote / rejected_no_action 是模拟盘在摘要判定**之后**
 *     才写进 PaperSignalCandidate 的（digest 判定是它的输入），拿来做提示会变成循环依赖，
 *     所以这里不读；「是否他人代述」需要频道的 kolNickname，摘要候选里没有，也不猜。
 *   - 只给**正面**提示：规则层没定位到买卖动作片段时一个字都不给（见下面注释），
 *     负面结论一律留给模型自己从正文判断。
 *
 * 2026-12-31 在 261 条生产候选上实测：条件句 3 条、计划语气 0 条、疑问句 0 条 ——
 * 规则层已经把「计划/条件/提问」的消息判成 plan/review，根本不会进盘中摘要候选，
 * 所以这几个提示对确认层的覆盖面很小；两处目标误判（帝凌枫、财经安妮）都不靠它，
 * 靠的是提示词里新加的三条规则。
 *
 * 纯函数，不碰数据库，方便单测。
 */
/** #157：给盘中候选算发言人身份参考（纯函数包装，便于单测与复用）。 */
export function speakerHintFields(
  content: string,
  opts: { channelName?: string | null; kolNickname?: string | null } = {},
): Pick<DigestCandidate, "speakerHint" | "speakerLabel"> {
  const result = detectSpeakerHint(content, {
    channelName: opts.channelName,
    kolNickname: opts.kolNickname,
  });
  return { speakerHint: result.hint, speakerLabel: result.label };
}

export function buildRuleLayerHint(
  content: string,
  opts: { channelName?: string | null; reference?: Date } = {},
): string {
  const raw = normalizeHtmlWhitespace(content ?? "");
  if (!raw.trim()) return "";
  const channelName = opts.channelName ?? null;
  const hits = findTradeActionHits(content ?? "", {
    channelName,
    kolNickname: null,
    reference: opts.reference,
  });
  // 规则层没定位到买卖动作片段时**一个字都不给**。
  // 「未定位」是个负面结论，而摘要候选恰恰是规则层判成买卖的消息 ——
  // 2026-12-31 在 261 条生产候选上实测有 99 条定位不到（消息级判定靠上下文/弱证据，
  // 位置级命中为空），给这 99 条挂一句「未定位」会把真信号往 noise 推。
  if (hits.length === 0) return "";
  const text = prepareSignalText(raw, channelName, null);
  const parts: string[] = [];
  const terms = [...new Set(hits.map((hit) => `${hit.action === "buy" ? "买入" : "卖出"}「${hit.term}」`))];
  parts.push(`动作词：${terms.join("、")}`);
  const flags = new Set<string>();
  for (const hit of hits) {
    // findTradeActionHits 的偏移是「归一化 + 预处理」之后的文本上的；
    // 对不上就不给位置型提示，宁可少给也不给错。
    if (text.slice(hit.start, hit.end) !== hit.term) continue;
    const [start, end] = tradeClauseRangeAt(text, hit.start);
    if (isConditionalTradeClause(text, start, end)) flags.add("动作片段含条件句");
    if (hasPlanIntentBefore(text, hit.start)) flags.add("动作片段含计划/意图语气");
    if (isQuestionClauseAt(text, hit.start)) flags.add("动作片段是疑问句");
  }
  parts.push(...flags);
  return parts.join("；");
}

/** #157 发言人参考行的文案（纯函数，方便单测）。 */
export function speakerHintLine(
  hint: "owner" | "member" | "unknown" | "no_header",
  label?: string | null,
): string {
  const tag = label ? `「${label}」` : "";
  switch (hint) {
    case "owner":
      return `行首标签${tag}与频道主昵称一致，疑似频道主本人发言（只作参考，不替代判断）`;
    case "member":
      return `行首标签${tag}不是频道主，疑似频道内其他成员发言（只作参考，不替代判断）`;
    case "unknown":
      return `发言人身份无法确认${tag ? `（行首标签${tag}）` : ""}（只作参考，不替代判断）`;
    default:
      return "";
  }
}

/**
 * #157 unknown 硬约束（落库前兜底，纯函数便于单测）：
 * 发言人身份无法确认（unknown）的候选**绝不 confirmed** ——
 * 从 confirmedIds 移到 unsureIds（进待确认队列）。member / no_header 不动；
 * 只对盘中候选生效（调用方只给 intraday 用）。
 */
export function applySpeakerHintGuard(
  verdict: DigestVerdictSets,
  items: readonly DigestCandidate[],
): DigestVerdictSets {
  const unknownIds = new Set(
    items.filter((item) => item.speakerHint === "unknown").map((item) => item.id),
  );
  if (unknownIds.size === 0) return verdict;
  const confirmed = new Set(verdict.confirmedIds);
  const moved: string[] = [];
  for (const id of unknownIds) {
    if (confirmed.delete(id)) moved.push(id);
  }
  if (moved.length === 0) return verdict;
  const unsure = new Set(verdict.unsureIds ?? []);
  for (const id of moved) unsure.add(id);
  // confirmed 里的 unknown 移走后，noise 里同名的由 merge 规则本就不该在；
  // 这里不动 noiseIds —— noise 本身就是「不算本人交易动作」，方向一致。
  return {
    confirmedIds: [...confirmed],
    noiseIds: [...verdict.noiseIds],
    unsureIds: [...unsure],
  };
}

function buildItems(
  items: readonly DigestCandidate[],
  kind: DigestKind,
  withRuleHints = true,
): string {
  return items
    .map((item) => {
      const line = `[${item.id}] ${item.time} ${item.channel}｜${item.content.slice(0, ITEM_CLIP)}`;
      // 规则层参考只进盘中：盘前计划提示词没有这条约定，行为必须保持不变。
      // withRuleHints=false 是「被上游 400 / 内容审核拒绝时」的降级版本（#155）。
      const hint = withRuleHints && kind === "intraday" ? item.ruleHint?.trim() : "";
      // #157 发言人身份参考同样只进盘中、同样受降级重试影响。
      const speaker = withRuleHints && kind === "intraday" && item.speakerHint
        ? speakerHintLine(item.speakerHint, item.speakerLabel)
        : "";
      const refs = [
        hint ? `（规则层参考：${hint}）` : "",
        speaker ? `（发言人参考：${speaker}）` : "",
      ].filter(Boolean);
      return refs.length > 0 ? `${line}\n  ${refs.join(" ")}` : line;
    })
    .join("\n");
}

/** 把上游错误压成一行短文本，方便进 warnings / 失败面板。 */
function clipError(error: string): string {
  return String(error ?? "").replace(/\s+/g, " ").slice(0, 160);
}

/**
 * 上游是不是因为 400 / 内容审核把这次请求拒了（#155）。
 *
 * 2026-12-31 真值集评测：带规则层参考行的 B03 批次连续两次返回
 * `HTTP 400 {"error":{"message":"Inappropriate input/output rejected for security reasons"}}`，
 * 去掉参考行后一次成功。带 hint 的请求撞到这类拒绝时自动降级重试一次。
 */
export function isContentModerationRejection(error: string): boolean {
  const text = String(error ?? "").toLowerCase();
  if (text.includes("http 400")) return true;
  return (
    text.includes("rejected for security")
    || text.includes("inappropriate input/output")
    || text.includes("content moderation")
    || text.includes("sensitive content")
    || text.includes("内容审核")
    || text.includes("安全原因")
  );
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

export interface ChannelSummary {
  channelId: string;
  channel: string;
  summary: string;
  points: string[];
  confirmedIds: string[];
  noiseIds: string[];
  /**
   * 这一轮最终仍然没有任何结论的 id（模型明说 unsure，或补问后仍没表态）。
   *
   * 它们在模拟盘眼里就是 unreviewed —— 不伪造结论，只保证「看得见」：
   * 记录里留着，/admin/paper-candidates 里能查。
   */
  unreviewedIds?: string[];
  /**
   * 最终判定集合里的 unsure（#155）。
   *
   * 两阶段仲裁之后，疑难子集里「两轮没都 confirmed」的条目都在这里 ——
   * 它们既不是 confirmed 也不是 noise，在模拟盘眼里就是 unreviewed（进待确认队列）。
   */
  unsureIds?: string[];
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
    unsureIds: summary.unsureIds ?? [],
    unreviewedIds: summary.unreviewedIds ?? [],
    model: summary.model,
    sourceCount: summary.sourceCount,
    updatedAt,
    sessionDate,
  }));
}

/** 汇总用的 LLM 调用签名（单测可以换掉它，不打真实模型）。 */
export type DigestLlmCaller = (options: CallLLMOptions) => Promise<LLMResult>;

export type ChannelDigestFailureReason =
  | "llm_failed"
  | "unparsable"
  | "deadline_exceeded"
  | "over_channel_limit";

/**
 * 失败发生在哪一轮（#155）：首轮（主批次 + 补问）还是第二轮仲裁。
 *
 * 失败面板靠它区分「首轮就没拿到结论」和「首轮拿到了、第二轮仲裁失败」。
 */
export type DigestStage = "first_round" | "second_round";

export interface ChannelDigestFailure {
  channelId: string;
  channel: string;
  sessionDate?: string | null;
  reason: ChannelDigestFailureReason;
  detail: string;
  /** 这个频道这一轮一共尝试了几次 LLM 调用（含重试）。 */
  attempts: number;
  /** 实际发出的 LLM 调用次数。 */
  llmCalls: number;
  /** 本轮候选条数。 */
  candidateCount: number;
  /** 仍然没有任何结论的 id 数。 */
  unreviewedCount: number;
  /** 首轮失败还是第二轮仲裁失败；旧记录没有这个字段。 */
  stage?: DigestStage;
}

export interface ChannelSummaryDeps {
  /** 注入的 LLM 调用（默认走真实的 callLLM，含备用模型机制）。 */
  callLLM?: DigestLlmCaller;
  /** 一批判定的最多尝试次数（含重试）。 */
  maxAttempts?: number;
  /** 补问最多几次（每频道只补一轮）。 */
  followupMaxCalls?: number;
  /** 补问一批最多送多少条。 */
  followupBatchSize?: number;
  charBudget?: number;
  maxBatches?: number;
  /** 绝对时间戳；到点之后不再发起新的**主批次** LLM 调用。 */
  deadlineAt?: number | null;
  /**
   * 补问的独立截止点（绝对时间戳）。不传时 = deadlineAt + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS；
   * deadlineAt 为 null（不设预算）时补问也不设预算。
   */
  followupDeadlineAt?: number | null;
  /**
   * 第二轮仲裁每频道最多发几次（#155）；**默认关闭（#157）**：不传时按环境变量
   * DIGEST_SECOND_STAGE_ENABLED 决定 —— 关（默认）= 0，最终判定等于首轮；开 = ARBITRATION_MAX_CALLS。
   * 传 0 = 不做第二轮，疑难条目沿用首轮判定（只给单测和特殊调用方用，生产不传）。
   * 盘前计划（kind="plan"）永远不做第二轮。
   */
  arbitrationMaxCalls?: number;
  /** 第二轮一批最多送多少条。 */
  arbitrationBatchSize?: number;
  /**
   * 第二轮的截止点（绝对时间戳）。不传时 = followupDeadlineAt + DIGEST_ARBITRATION_EXTRA_BUDGET_MS；
   * followupDeadlineAt 为 null（不设预算）时第二轮也不设预算。
   */
  arbitrationDeadlineAt?: number | null;
  /** 整轮共享的第二轮调用上限（跨频道）；remaining <= 0 之后不再发第二轮。 */
  arbitrationBudget?: { remaining: number } | null;
}

/** 一个失败批次：这一批 id 这一轮没有任何结论。 */
export interface ChannelBatchFailureEntry {
  reason: ChannelDigestFailureReason;
  detail: string;
  /** 这一批的候选条数。 */
  count: number;
  /** 这一批的候选 id。 */
  ids: string[];
  /** 这一批实际发出的 LLM 调用次数（0 = 预算已用尽、一次都没发）。 */
  llmCalls: number;
  /** 首轮（主批次/补问）失败还是第二轮仲裁失败。 */
  stage?: DigestStage;
}

/**
 * 失败面板上的一句话（#155）：**首轮**批次失败还是**第二轮仲裁**失败。
 *
 * 面板（/admin/paper-candidates）直接展示 detail 文本，所以阶段必须写进这句话里；
 * 结构化的 `stage` 字段同时落库，方便接口侧按阶段筛。
 */
export function describeBatchFailure(failure: ChannelBatchFailureEntry): string {
  const stage = failure.stage === "second_round" ? "第二轮仲裁" : "首轮";
  return `${stage}批次失败（${failure.count} 条，LLM 调用 ${failure.llmCalls} 次）：${failure.detail}`;
}

export interface ChannelSummaryOutcome {
  summary: ChannelSummary | null;
  /** 这个频道本轮没总结出来的原因；成功时为 null。 */
  failure: ChannelDigestFailure | null;
  /**
   * 本轮每个失败批次（含被预算截断、一次都没发出去的批次）。
   * 即使频道最终因为补问拿回了部分结论而算「成功」，这些批次仍然可见 ——
   * 13:30 / 14:30 轮的 deadline_exceeded 以前就是这样在补问成功后被静默吞掉的。
   */
  batchFailures: ChannelBatchFailureEntry[];
  /** 成功但有瑕疵时的说明（部分批次失败、超预算溢出、补问后仍有遗漏）。 */
  warnings: string[];
  llmCalls: number;
  attempts: number;
  followupCalls: number;
  /** 第二轮仲裁实际发出的调用次数（#155）。 */
  arbitrationCalls: number;
  batchCount: number;
}

interface JsonAttemptResult {
  ok: boolean;
  obj: Record<string, unknown> | null;
  model: string;
  attempts: number;
  calls: number;
  reason: "llm_failed" | "unparsable" | "deadline_exceeded" | null;
  detail: string;
  /** 这次请求是否因为 400 / 内容审核被拒而降级掉规则层参考行重试过（#155）。 */
  hintDowngraded: boolean;
  /** 触发降级的上游错误（截断后的短文本）。 */
  downgradeReason: string;
}

/**
 * 发一次判定请求，失败（LLM 报错 / 输出解析不出 JSON）就重试。
 *
 * 重试沿用 callLLM 自身的备用模型机制 —— 同一个请求再走一遍，模型池会跳过刚失败的模型。
 * 到点（deadlineAt）之后不再发起新的调用，剩下的一律记 deadline_exceeded。
 *
 * #155：带规则层参考行的请求被上游 400 / 内容审核拒绝时，用 downgradeOptions 去掉参考行
 * **再试一次**（不额外消耗重试次数，但计入调用台账）；仍然失败就走原来的失败路径。
 */
async function requestJsonWithRetry(params: {
  caller: DigestLlmCaller;
  options: CallLLMOptions;
  maxAttempts: number;
  deadlineAt: number | null;
  /** 同一个请求「去掉规则层参考行」的版本；只有真的带了参考行才传。 */
  downgradeOptions?: () => CallLLMOptions;
}): Promise<JsonAttemptResult> {
  const maxAttempts = Math.max(1, Math.floor(params.maxAttempts));
  let calls = 0;
  let lastReason: JsonAttemptResult["reason"] = null;
  let lastDetail = "";
  let hintDowngraded = false;
  let downgradeReason = "";

  // 把这一次调用的超时夹到剩余预算之内：以前只检查「到点没有」再按固定 90 秒发，
  // 一次在途调用能把整轮拖过路由 maxDuration（14:30 轮 320 秒就是这么来的）。
  const clampToDeadline = (options: CallLLMOptions): CallLLMOptions => {
    if (params.deadlineAt === null) return options;
    const remaining = params.deadlineAt - Date.now();
    return {
      ...options,
      timeoutMs: Math.max(1_000, Math.min(options.timeoutMs ?? Infinity, remaining)),
    };
  };

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (params.deadlineAt !== null && Date.now() >= params.deadlineAt) {
      return {
        ok: false,
        obj: null,
        model: "",
        attempts: calls,
        calls,
        reason: "deadline_exceeded",
        detail: "汇总时间预算已用尽，本轮不再发起新的 LLM 调用",
        hintDowngraded,
        downgradeReason,
      };
    }
    // 一旦降级过，之后的每一次重试都发**不带参考行**的版本：
    // 已经被审核拒过的原文再带 hint 重试，只会白白再撞一次 400。
    const downgradedOptions = params.downgradeOptions && hintDowngraded
      ? params.downgradeOptions()
      : null;
    calls += 1;
    let llm = await params.caller(clampToDeadline(downgradedOptions ?? params.options));
    if (
      !llm.ok
      && params.downgradeOptions
      && !hintDowngraded
      && isContentModerationRejection(llm.error)
    ) {
      // 上游内容审核把带参考行的请求拒了：去掉参考行再试一次（只降级一次）。
      hintDowngraded = true;
      downgradeReason = clipError(llm.error);
      if (params.deadlineAt === null || Date.now() < params.deadlineAt) {
        calls += 1;
        llm = await params.caller(clampToDeadline(params.downgradeOptions()));
      }
    }
    if (!llm.ok) {
      lastReason = "llm_failed";
      lastDetail = hintDowngraded
        ? `${llm.error}（已去掉规则层参考行重试一次）`
        : llm.error;
      continue;
    }
    const obj = extractJsonObject(llm.content);
    if (!obj) {
      lastReason = "unparsable";
      lastDetail = "模型输出里解析不出 JSON 对象（多半是思考吃光了输出预算，或输出被截断）";
      continue;
    }
    return {
      ok: true,
      obj,
      model: llm.model,
      attempts: calls,
      calls,
      reason: null,
      detail: "",
      hintDowngraded,
      downgradeReason,
    };
  }

  return {
    ok: false,
    obj: null,
    model: "",
    attempts: calls,
    calls,
    reason: lastReason ?? "llm_failed",
    detail: lastDetail,
    hintDowngraded,
    downgradeReason,
  };
}

function readVerdictSets(obj: Record<string, unknown>): DigestVerdictSets {
  return {
    confirmedIds: asStringArray(obj.confirmedIds),
    noiseIds: asStringArray(obj.noiseIds),
    unsureIds: asStringArray(obj.unsureIds),
  };
}

/**
 * 总结一个频道，并且保证「每条输入 id 都被表态过」。
 *
 * 流程：
 *   1. 按字符预算分批（不截断），每批单独判定；
 *   2. 合并各批判定（confirmed > noise > unsure）；
 *   3. 校验覆盖率：三个数组里都没出现的 id 用小批量**补问一轮**（只送遗漏的 id）；
 *   4. 第二轮仲裁（#155，只盘中）：疑难子集 = 首轮 unsure / 未表态 + 首轮 confirmed 但
 *      确认层自己解析不出具体个股；用**同一套提示词、同一个主路模型**再判一次，
 *      最终只有「两轮都 confirmed」才 confirmed，其余一律 unsure；
 *   5. 仍然没有结论的保持 unreviewed —— 不伪造结论。
 *
 * 返回 null summary 表示这个频道这一轮没总结出来（失败原因在 failure 里）。
 */
export async function summarizeChannelWithCoverage(
  kind: DigestKind,
  channelId: string,
  channel: string,
  items: readonly DigestCandidate[],
  deps: ChannelSummaryDeps = {},
): Promise<ChannelSummaryOutcome> {
  const caller: DigestLlmCaller = deps.callLLM ?? ((options) => callLLM(options));
  const maxAttempts = deps.maxAttempts ?? CHANNEL_SUMMARY_MAX_ATTEMPTS;
  const followupMaxCalls = deps.followupMaxCalls ?? FOLLOWUP_MAX_CALLS;
  const followupBatchSize = deps.followupBatchSize ?? FOLLOWUP_BATCH_SIZE;
  const charBudget = deps.charBudget ?? PER_CHANNEL_CHAR_BUDGET;
  const deadlineAt = deps.deadlineAt ?? null;
  // 补问的独立预算：主批次截止点之后再给补问 DIGEST_FOLLOWUP_EXTRA_BUDGET_MS，
  // 两者之和 = DIGEST_TOTAL_BUDGET_MS，保证整轮仍在路由 maxDuration 之内。
  const followupDeadlineAt = deps.followupDeadlineAt ?? (
    deadlineAt === null ? null : deadlineAt + DIGEST_FOLLOWUP_EXTRA_BUDGET_MS
  );
  // 第二轮仲裁（#155）只对盘中生效：盘前计划不进模拟盘，没有「两轮都 confirmed」这回事。
  // #157：默认关闭 —— 不设 DIGEST_SECOND_STAGE_ENABLED 时不发第二轮，最终判定 = 首轮。
  // deps.arbitrationMaxCalls 仍然优先（单测与特殊调用方显式指定时按它来）。
  const arbitrationMaxCalls = kind === "intraday"
    ? (deps.arbitrationMaxCalls ?? (isSecondStageEnabled() ? ARBITRATION_MAX_CALLS : 0))
    : 0;
  const arbitrationBatchSize = deps.arbitrationBatchSize ?? ARBITRATION_BATCH_SIZE;
  const arbitrationDeadlineAt = deps.arbitrationDeadlineAt ?? (
    followupDeadlineAt === null ? null : followupDeadlineAt + DIGEST_ARBITRATION_EXTRA_BUDGET_MS
  );
  const arbitrationBudget = deps.arbitrationBudget ?? null;

  const allIds = items.map((item) => item.id);
  const allIdSet = new Set(allIds);
  const { batches, overflow } = splitDigestItemsIntoBatches(
    items,
    charBudget,
    deps.maxBatches ?? MAX_BATCHES_PER_CHANNEL,
  );

  const systemPrompt = kind === "plan" ? PLAN_CHANNEL_PROMPT : INTRADAY_CHANNEL_PROMPT;
  const followupPrompt = kind === "plan" ? PLAN_FOLLOWUP_PROMPT : INTRADAY_FOLLOWUP_PROMPT;

  /**
   * 组一次判定请求。`withRuleHints=false` 就是「去掉规则层参考行」的降级版本 ——
   * 带 hint 的请求被上游 400 / 内容审核拒绝时用它重试一次（#155）。
   */
  const buildJudgeOptions = (params: {
    prompt: string;
    batch: readonly DigestCandidate[];
    purpose: string;
    timeoutMs: number;
    header?: string;
    withRuleHints?: boolean;
  }): CallLLMOptions => ({
    messages: [
      { role: "system", content: params.prompt },
      {
        role: "user",
        content: `${params.header ?? `以下是 ${params.batch.length} 条消息，每行开头方括号里是消息 id：`}\n\n${buildItems(params.batch, kind, params.withRuleHints ?? true)}`,
      },
    ],
    purpose: params.purpose,
    maxTokens: CHANNEL_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    timeoutMs: params.timeoutMs,
  });

  /** 只有这一批真的带了规则层参考行，降级重试才有意义。 */
  const hasRuleHints = (batch: readonly DigestCandidate[]): boolean =>
    kind === "intraday" && batch.some((item) => Boolean(item.ruleHint?.trim()));

  const verdictParts: DigestVerdictSets[] = [];
  const points: string[] = [];
  const warnings: string[] = [];
  let summaryText = "";
  let model = "";
  let llmCalls = 0;
  let attempts = 0;
  let batchFailures = 0;
  let lastReason: ChannelDigestFailureReason = "llm_failed";
  let lastDetail = "";
  const batchFailureEntries: ChannelBatchFailureEntry[] = [];

  for (const batch of batches) {
    const result = await requestJsonWithRetry({
      caller,
      options: buildJudgeOptions({
        prompt: systemPrompt,
        batch,
        purpose: `channel_digest_${kind}_channel`,
        timeoutMs: CHANNEL_CALL_TIMEOUT_MS,
      }),
      downgradeOptions: hasRuleHints(batch)
        ? () => buildJudgeOptions({
            prompt: systemPrompt,
            batch,
            purpose: `channel_digest_${kind}_channel`,
            timeoutMs: CHANNEL_CALL_TIMEOUT_MS,
            withRuleHints: false,
          })
        : undefined,
      maxAttempts,
      deadlineAt,
    });
    llmCalls += result.calls;
    attempts += result.attempts;
    if (result.hintDowngraded) {
      warnings.push(
        `带规则层参考行的请求被上游拒绝（${result.downgradeReason}），已去掉参考行重试一次`,
      );
    }
    if (!result.ok || !result.obj) {
      batchFailures += 1;
      lastReason = result.reason ?? "llm_failed";
      lastDetail = result.detail;
      batchFailureEntries.push({
        reason: lastReason,
        detail: result.detail,
        count: batch.length,
        ids: batch.map((item) => item.id),
        llmCalls: result.calls,
        stage: "first_round",
      });
      warnings.push(`批次失败（${batch.length} 条）：${result.reason} ${result.detail}`);
      continue;
    }
    verdictParts.push(readVerdictSets(result.obj));
    if (!model) model = result.model;
    if (!summaryText && typeof result.obj.summary === "string") {
      summaryText = result.obj.summary.trim();
    }
    for (const point of asStringArray(result.obj.points)) {
      if (points.length >= CHANNEL_POINTS_LIMIT) break;
      if (!points.includes(point)) points.push(point);
    }
  }

  let verdict = mergeChannelVerdicts(verdictParts, allIdSet);

  // 补问：只送完全没表态的 id（模型遗漏 + 整批失败 + 超预算溢出），每频道最多一轮、调用数封顶。
  const pendingIds = missingVerdictIds(allIds, verdict);
  let followupCalls = 0;
  if (pendingIds.length > 0 && followupMaxCalls > 0) {
    const itemById = new Map(items.map((item) => [item.id, item]));
    const pendingItems = pendingIds
      .map((id) => itemById.get(id))
      .filter((item): item is DigestCandidate => Boolean(item));
    const chunks = chunkItemsForFollowup(pendingItems, followupBatchSize, charBudget).slice(
      0,
      Math.max(0, Math.floor(followupMaxCalls)),
    );
    for (const chunk of chunks) {
      const result = await requestJsonWithRetry({
        caller,
        options: buildJudgeOptions({
          prompt: followupPrompt,
          batch: chunk,
          purpose: `channel_digest_${kind}_coverage_followup`,
          timeoutMs: FOLLOWUP_CALL_TIMEOUT_MS,
          header: `以下是 ${chunk.length} 条上一轮没有表态的消息，每行开头方括号里是消息 id：`,
        }),
        downgradeOptions: hasRuleHints(chunk)
          ? () => buildJudgeOptions({
              prompt: followupPrompt,
              batch: chunk,
              purpose: `channel_digest_${kind}_coverage_followup`,
              timeoutMs: FOLLOWUP_CALL_TIMEOUT_MS,
              header: `以下是 ${chunk.length} 条上一轮没有表态的消息，每行开头方括号里是消息 id：`,
              withRuleHints: false,
            })
          : undefined,
        maxAttempts: FOLLOWUP_MAX_ATTEMPTS,
        deadlineAt: followupDeadlineAt,
      });
      llmCalls += result.calls;
      attempts += result.attempts;
      followupCalls += 1;
      if (result.hintDowngraded) {
        warnings.push(
          `补问带规则层参考行的请求被上游拒绝（${result.downgradeReason}），已去掉参考行重试一次`,
        );
      }
      if (!result.ok || !result.obj) {
        warnings.push(`补问失败（${chunk.length} 条）：${result.reason} ${result.detail}`);
        continue;
      }
      verdictParts.push(readVerdictSets(result.obj));
      if (!model) model = result.model;
    }
    verdict = mergeChannelVerdicts(verdictParts, allIdSet);
  }

  // ---- 第二轮仲裁（#155）：只送疑难子集，R3 = 两轮都 confirmed 才 confirmed ----
  let arbitrationCalls = 0;
  let finalVerdict = verdict;
  const hardCandidates = arbitrationMaxCalls > 0
    ? selectArbitrationCandidates(items, verdict)
    : [];
  const hardIds = hardCandidates.map((candidate) => candidate.id);
  if (hardIds.length > 0) {
    const itemById = new Map(items.map((item) => [item.id, item]));
    const hardItems = hardIds
      .map((id) => itemById.get(id))
      .filter((item): item is DigestCandidate => Boolean(item));
    warnings.push(
      `疑难子集 ${hardIds.length} 条进入第二轮仲裁（${hardCandidates
        .map((candidate) => `${candidate.id}:${candidate.reasons.join("+")}`)
        .join("，")}）`,
    );
    const chunks = chunkItemsForFollowup(hardItems, arbitrationBatchSize, charBudget);
    const allowed = Math.max(0, Math.floor(arbitrationMaxCalls));
    const sent = chunks.slice(0, allowed);
    const skipped = chunks.slice(allowed).flat();
    if (skipped.length > 0) {
      warnings.push(
        `第二轮仲裁调用上限（每频道 ${allowed} 次），${skipped.length} 条疑难候选没能送进第二轮，保持未评审（进待确认队列）`,
      );
    }
    const secondParts: DigestVerdictSets[] = [];
    for (const chunk of sent) {
      if (arbitrationBudget && arbitrationBudget.remaining <= 0) {
        warnings.push(
          `整轮第二轮仲裁调用已达上限，${chunk.length} 条疑难候选保持未评审（进待确认队列）`,
        );
        continue;
      }
      if (arbitrationBudget) arbitrationBudget.remaining -= 1;
      // 第二轮用**首轮同一套提示词**（systemPrompt = INTRADAY_CHANNEL_PROMPT），
      // 不放宽任何一条规则；模型仍走 callLLM 的主路（deepseek-v4.1-flash）。
      const result = await requestJsonWithRetry({
        caller,
        options: buildJudgeOptions({
          prompt: systemPrompt,
          batch: chunk,
          purpose: `channel_digest_${kind}_arbitration`,
          timeoutMs: ARBITRATION_CALL_TIMEOUT_MS,
        }),
        downgradeOptions: hasRuleHints(chunk)
          ? () => buildJudgeOptions({
              prompt: systemPrompt,
              batch: chunk,
              purpose: `channel_digest_${kind}_arbitration`,
              timeoutMs: ARBITRATION_CALL_TIMEOUT_MS,
              withRuleHints: false,
            })
          : undefined,
        maxAttempts: ARBITRATION_MAX_ATTEMPTS,
        deadlineAt: arbitrationDeadlineAt,
      });
      llmCalls += result.calls;
      attempts += result.attempts;
      arbitrationCalls += 1;
      if (result.hintDowngraded) {
        warnings.push(
          `第二轮带规则层参考行的请求被上游拒绝（${result.downgradeReason}），已去掉参考行重试一次`,
        );
      }
      if (!result.ok || !result.obj) {
        batchFailureEntries.push({
          reason: result.reason ?? "llm_failed",
          detail: result.detail,
          count: chunk.length,
          ids: chunk.map((item) => item.id),
          llmCalls: result.calls,
          stage: "second_round",
        });
        warnings.push(
          `第二轮仲裁失败（${chunk.length} 条）：${result.reason} ${result.detail}；这些条目保持未评审（进待确认队列）`,
        );
        continue;
      }
      secondParts.push(readVerdictSets(result.obj));
      if (!model) model = result.model;
    }
    finalVerdict = applyTwoStageVerdicts(
      verdict,
      mergeChannelVerdicts(secondParts, new Set(hardIds)),
      hardIds,
    );
  }

  // #157 unknown 硬约束（只对盘中生效）：unknown 绝不 confirmed，落库前兜底改 unsure。
  if (kind === "intraday") {
    finalVerdict = applySpeakerHintGuard(finalVerdict, items);
  }

  const unreviewedIds = unreviewedVerdictIds(allIds, finalVerdict);
  const sentCount = items.length - overflow.length;
  if (overflow.length > 0) {
    warnings.push(
      `超出分批上限（${MAX_BATCHES_PER_CHANNEL} 批 × ${charBudget} 字符），${overflow.length} 条候选没能送进模型，保持未评审`,
    );
  }
  const stillMissing = missingVerdictIds(allIds, finalVerdict);
  if (stillMissing.length > 0) {
    warnings.push(`${stillMissing.length} 条候选补问后仍然没有表态，保持未评审（进待确认队列）`);
  }
  if (finalVerdict.unsureIds.length > 0) {
    warnings.push(
      `${finalVerdict.unsureIds.length} 条候选最终没有定论（unsure，含第二轮仲裁未达成两轮都 confirmed），保持未评审（进待确认队列）`,
    );
  }

  const judgedCount = finalVerdict.confirmedIds.length + finalVerdict.noiseIds.length;
  if (judgedCount === 0) {
    return {
      summary: null,
      failure: {
        channelId,
        channel,
        reason: batchFailures > 0 ? lastReason : "llm_failed",
        detail: warnings.join("；") || lastDetail || "这个频道本轮没有拿到任何结论",
        attempts,
        llmCalls,
        candidateCount: items.length,
        unreviewedCount: unreviewedIds.length,
        stage: "first_round",
      },
      batchFailures: batchFailureEntries,
      warnings,
      llmCalls,
      attempts,
      followupCalls,
      arbitrationCalls,
      batchCount: batches.length,
    };
  }

  return {
    summary: {
      channelId,
      channel,
      summary: summaryText,
      points: points.slice(0, CHANNEL_POINTS_LIMIT),
      confirmedIds: finalVerdict.confirmedIds,
      noiseIds: finalVerdict.noiseIds,
      unsureIds: finalVerdict.unsureIds,
      unreviewedIds,
      model,
      sourceCount: sentCount,
    },
    failure: null,
    batchFailures: batchFailureEntries,
    warnings,
    llmCalls,
    attempts,
    followupCalls,
    arbitrationCalls,
    batchCount: batches.length,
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
  /** 这一轮每个失败频道的原因（成功的频道不在里面）。 */
  failures?: ChannelDigestFailure[];
}

async function refreshDigest(
  kind: DigestKind,
  candidates: DigestCandidate[],
  sessionDate: string | null = null,
  opts: { deadlineMs?: number; followupExtraMs?: number; arbitrationExtraMs?: number } = {},
): Promise<DigestResult> {
  if (candidates.length === 0) return { digest: null, reason: "no_source" };

  // 按频道分组 —— 键用稳定 channelId，名字只是展示；两个频道重名不会串。
  const byChannel = new Map<string, DigestCandidate[]>();
  for (const item of candidates) {
    const list = byChannel.get(item.channelId) ?? [];
    list.push(item);
    byChannel.set(item.channelId, list);
  }
  const allGroups = Array.from(byChannel.entries());
  const groups = allGroups.slice(0, MAX_CHANNELS);
  // 超过 MAX_CHANNELS 的频道以前是静默丢掉的；现在至少记成一条可见的失败。
  const overLimit = allGroups.slice(MAX_CHANNELS);

  const deadlineAt = Date.now() + (opts.deadlineMs ?? DIGEST_RUN_BUDGET_MS);
  const followupExtraMs = opts.followupExtraMs ?? DIGEST_FOLLOWUP_EXTRA_BUDGET_MS;
  const followupDeadlineAt = followupExtraMs > 0 ? deadlineAt + followupExtraMs : deadlineAt;
  // 第二轮仲裁的独立预算（#155）；传 0 = 第二轮只在补问预算的剩余时间里跑（归档路径用）。
  const arbitrationExtraMs = opts.arbitrationExtraMs ?? DIGEST_ARBITRATION_EXTRA_BUDGET_MS;
  const arbitrationDeadlineAt = arbitrationExtraMs > 0
    ? followupDeadlineAt + arbitrationExtraMs
    : followupDeadlineAt;
  // 整轮所有频道共享的第二轮调用上限 —— 第二轮是「更保守」的一步，不能无限堆调用。
  const arbitrationBudget = { remaining: ARBITRATION_MAX_TOTAL_CALLS };
  const outcomes = await mapWithConcurrency(
    groups,
    CHANNEL_CONCURRENCY,
    async ([channelId, items]) =>
      summarizeChannelWithCoverage(kind, channelId, items[0]?.channel ?? "", items, {
        deadlineAt,
        followupDeadlineAt,
        arbitrationDeadlineAt,
        arbitrationBudget,
      }),
  );

  const summaries = outcomes
    .map((outcome) => outcome.summary)
    .filter((summary): summary is ChannelSummary => summary !== null);
  const failures: ChannelDigestFailure[] = outcomes
    .map((outcome) => outcome.failure)
    .filter((failure): failure is ChannelDigestFailure => failure !== null);
  // 频道整体失败之外，每个被预算截断/失败的批次也单独记一条，
  // 这样补问拿回部分结论的频道不会把「中途 deadline_exceeded」静默吞掉。
  for (const outcome of outcomes) {
    for (const batchFailure of outcome.batchFailures) {
      failures.push({
        channelId: outcome.summary?.channelId ?? outcome.failure?.channelId ?? "",
        channel: outcome.summary?.channel ?? outcome.failure?.channel ?? "",
        sessionDate: sessionDate,
        reason: batchFailure.reason,
        detail: describeBatchFailure(batchFailure),
        attempts: outcome.attempts,
        llmCalls: batchFailure.llmCalls,
        candidateCount: batchFailure.count,
        unreviewedCount: batchFailure.ids.length,
        stage: batchFailure.stage ?? "first_round",
      });
    }
  }
  for (const [channelId, items] of overLimit) {
    failures.push({
      channelId,
      channel: items[0]?.channel ?? "",
      sessionDate,
      reason: "over_channel_limit",
      detail: `一次最多总结 ${MAX_CHANNELS} 个频道，这个频道本轮被跳过`,
      attempts: 0,
      llmCalls: 0,
      candidateCount: items.length,
      unreviewedCount: items.length,
    });
  }
  for (const failure of failures) failure.sessionDate = sessionDate;
  for (const outcome of outcomes) {
    for (const warning of outcome.warnings) {
      logInfo("research_digest", "channel_summary_warning", {
        kind,
        sessionDate,
        warning,
      });
    }
  }
  // 失败原因落库：管理端要能查到「哪个频道这一轮没总结出来、为什么」。
  await recordChannelDigestFailures({
    kind,
    sessionDate,
    failures,
    roundAt: new Date().toISOString(),
  }).catch(() => null);

  if (summaries.length === 0) {
    return {
      digest: null,
      reason: "llm_failed",
      detail: "所有频道的摘要都失败了",
      failures,
    };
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
      unsureIds: summary.unsureIds ?? [],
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
  return { digest, failures };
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
  opts: {
    force?: boolean;
    deadlineMs?: number;
    followupExtraMs?: number;
    arbitrationExtraMs?: number;
  } = {},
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
      // 规则层参考行（#145）：实时路径与归档路径必须同一个口径，
      // 带 hint 被上游 400 / 内容审核拒绝时会自动去掉 hint 重试一次（#155）。
      ruleHint: buildRuleLayerHint(signal.content, {
        channelName: channel.name,
        reference: signal.createdAt ? new Date(signal.createdAt) : undefined,
      }),
      // #157 发言人身份参考：跟规则层参考同一路径计算，同样只作参考。
      ...speakerHintFields(signal.content, {
        channelName: channel.name,
        kolNickname: channel.kolNickname,
      }),
    })),
  );
  // 这一场 = 盘中窗口终点那天
  return refreshDigest("intraday", candidates, result.date, {
    deadlineMs: opts.deadlineMs,
    followupExtraMs: opts.followupExtraMs,
    arbitrationExtraMs: opts.arbitrationExtraMs,
  });
}

export interface SessionDigestRecords {
  sessionDate: string;
  records: ChannelDigestRecord[];
  headline: string | null;
  /** 这一轮没总结出来的频道及原因。 */
  failures: ChannelDigestFailure[];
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
  opts: {
    channelIds?: readonly string[];
    deadlineMs?: number;
    /** 补问预算（毫秒）；默认 DIGEST_FOLLOWUP_EXTRA_BUDGET_MS。传 0 = 补问不另给预算。 */
    followupExtraMs?: number;
    /** 第二轮仲裁预算（毫秒）；默认 DIGEST_ARBITRATION_EXTRA_BUDGET_MS。传 0 = 不另给预算。 */
    arbitrationExtraMs?: number;
  } = {},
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
      ruleHint: buildRuleLayerHint(signal.content, {
        channelName: channel.name,
        reference: signal.createdAt ? new Date(signal.createdAt) : undefined,
      }),
      // #157 发言人身份参考：跟规则层参考同一路径计算，同样只作参考。
      ...speakerHintFields(signal.content, {
        channelName: channel.name,
        kolNickname: channel.kolNickname,
      }),
    })),
  );
  if (candidates.length === 0) return null;

  const byChannel = new Map<string, DigestCandidate[]>();
  for (const item of candidates) {
    const list = byChannel.get(item.channelId) ?? [];
    list.push(item);
    byChannel.set(item.channelId, list);
  }
  const wanted = opts.channelIds ? new Set(opts.channelIds) : null;
  const allGroups = Array.from(byChannel.entries()).filter(
    ([channelId]) => !wanted || wanted.has(channelId),
  );
  const groups = allGroups.slice(0, MAX_CHANNELS);
  const overLimit = allGroups.slice(MAX_CHANNELS);

  const deadlineAt = Date.now() + (opts.deadlineMs ?? DIGEST_RUN_BUDGET_MS);
  const followupExtraMs = opts.followupExtraMs ?? DIGEST_FOLLOWUP_EXTRA_BUDGET_MS;
  const followupDeadlineAt = followupExtraMs > 0 ? deadlineAt + followupExtraMs : deadlineAt;
  const arbitrationExtraMs = opts.arbitrationExtraMs ?? DIGEST_ARBITRATION_EXTRA_BUDGET_MS;
  const arbitrationDeadlineAt = arbitrationExtraMs > 0
    ? followupDeadlineAt + arbitrationExtraMs
    : followupDeadlineAt;
  const arbitrationBudget = { remaining: ARBITRATION_MAX_TOTAL_CALLS };
  const outcomes = await mapWithConcurrency(
    groups,
    CHANNEL_CONCURRENCY,
    async ([channelId, items]) =>
      summarizeChannelWithCoverage("intraday", channelId, items[0]?.channel ?? "", items, {
        deadlineAt,
        followupDeadlineAt,
        arbitrationDeadlineAt,
        arbitrationBudget,
      }),
  );

  const summaries = outcomes
    .map((outcome) => outcome.summary)
    .filter((summary): summary is ChannelSummary => summary !== null);
  const failures: ChannelDigestFailure[] = outcomes
    .map((outcome) => outcome.failure)
    .filter((failure): failure is ChannelDigestFailure => failure !== null);
  // 频道整体失败之外，每个被预算截断/失败的批次也单独记一条，
  // 这样补问拿回部分结论的频道不会把「中途 deadline_exceeded」静默吞掉。
  for (const outcome of outcomes) {
    for (const batchFailure of outcome.batchFailures) {
      failures.push({
        channelId: outcome.summary?.channelId ?? outcome.failure?.channelId ?? "",
        channel: outcome.summary?.channel ?? outcome.failure?.channel ?? "",
        sessionDate: tradingDate,
        reason: batchFailure.reason,
        detail: describeBatchFailure(batchFailure),
        attempts: outcome.attempts,
        llmCalls: batchFailure.llmCalls,
        candidateCount: batchFailure.count,
        unreviewedCount: batchFailure.ids.length,
        stage: batchFailure.stage ?? "first_round",
      });
    }
  }
  for (const [channelId, items] of overLimit) {
    failures.push({
      channelId,
      channel: items[0]?.channel ?? "",
      sessionDate: tradingDate,
      reason: "over_channel_limit",
      detail: `一次最多总结 ${MAX_CHANNELS} 个频道，这个频道本轮被跳过`,
      attempts: 0,
      llmCalls: 0,
      candidateCount: items.length,
      unreviewedCount: items.length,
    });
  }
  for (const failure of failures) failure.sessionDate = tradingDate;
  await recordChannelDigestFailures({
    kind: "intraday",
    sessionDate: tradingDate,
    failures,
    roundAt: new Date().toISOString(),
  }).catch(() => null);
  if (summaries.length === 0) return null;

  const merged = await mergeSummaries("intraday", summaries);
  const updatedAt = new Date().toISOString();
  const records = buildChannelDigestRecords(summaries, updatedAt, tradingDate);
  return { sessionDate: tradingDate, records, headline: merged.headline || null, failures };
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
  /** 稳定频道 id（payload 里一直都有，只是以前类型里没声明）。 */
  channelId?: string | null;
  summary: string;
  points: string[];
  confirmedIds: string[];
  noiseIds: string[];
  /**
   * 最终判定集合里的 unsure（#155）：两阶段仲裁之后「两轮没都 confirmed」的疑难条目。
   * 旧记录没有这个字段。
   */
  unsureIds?: string[];
  /**
   * 这一轮最终仍然没有任何结论的 id（模型 unsure / 补问后仍没表态）。
   * 模拟盘眼里就是 unreviewed；这里只是留痕，方便管理端查。
   */
  unreviewedIds?: string[];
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
