import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { runMapReduceSummary } from "@/lib/map-reduce-summary";
import { appendUniqueOcrText, normalizeHtmlWhitespace } from "@/lib/text-normalize";
import { isPlanAction, isTradeAction, type TradingAction } from "@/lib/trading-signal";
import { readSignalLedger, resolveReadySignalLedgerVersion } from "@/lib/signal-ledger-read";
import { readOverrides, overrideVersionStamp } from "@/lib/signal-overrides";

export interface ChannelTodaySummarySection {
  id: string;
  title: string;
  body: string;
}

export interface ChannelTodaySummary {
  channelId: string;
  name: string;
  icon: string | null;
  description: string | null;
  category: string | null;
  found: boolean;
  content: string;
  sections: ChannelTodaySummarySection[];
  messageCount: number;
  sampledCount: number;
  chunkCount: number;
  windowStartLabel: string;
  windowEndLabel: string;
  generatedAt: string;
  model: string;
  provider: string;
  disclaimer: string;
}

interface SummaryMessageRow {
  id: string;
  content: string;
  createdAt: Date;
  channel: {
    name: string;
    kolNickname: string | null;
    icon: string | null;
    description: string | null;
    category: string | null;
  };
  imagesList: { ocrText: string | null }[];
  links: {
    url: string;
    urlType: string;
    fetchStatus: string;
    extractedText: string | null;
    artifacts: {
      kind: string;
      status: string;
      content: string | null;
    }[];
  }[];
}

interface SummaryCandidate {
  row: SummaryMessageRow;
  block: string;
  normalized: string;
  fingerprint: string;
  score: number;
}

interface SummarySamplingPlan {
  mode: "direct" | "bucketed";
  totalTarget: number;
  bucketCount: number;
  perBucket: number;
  recentBucketBonus: number;
}

const SUMMARY_CACHE_TTL_SECONDS = 10 * 60;
const CONTENT_CLIP = 320;
const LINK_CLIP = 220;
const AUDIO_CLIP = 260;
const CHUNK_MAX_CHARS = 9_000;
// 给足预算：M3.1 的思考和正文共用 max_tokens，给小了正文会被挤没。
const MAX_CHUNK_TOKENS = 8_000;
const MAX_MERGE_TOKENS = 8_000;
// 带思考的 M3.1 一次分块要 50~110 秒，120 秒会打到一半被掐断
const LLM_TIMEOUT_MS = 240_000;
const SUMMARY_DISCLAIMER =
  "本页仅聚合呈现频道当日公开观点与线索，不构成任何投资建议。高频渠道口径、图片 OCR 与外链提取内容仍需结合原始材料交叉验证。";

const SUMMARY_SYSTEM_PROMPT = [
  "你是 MsgFlow 的单频道当日总结助手。",
  "你的任务是只基于给定材料，整理一个频道今天从 00:00 到当前时刻的发言重点。",
  "严格忠于材料，不补充外部事实，不编造因果，不给买卖建议，不写目标价，不判断涨跌胜率。",
  "如果材料里存在互相矛盾、情绪化、未经证实或口径反复的内容，要明确写成分歧或待验证点。",
  "输出必须严格使用以下 6 个二级标题，顺序不能变：",
  "## 今日结论",
  "## 核心主线",
  "## 板块聚焦",
  "## 分歧与情绪",
  "## 值得回看",
  "## 风险与待验证",
  "",
  "**重点说明**：",
  "- 「核心主线」：总结全天最重要的1-3条市场/投资主线，跨板块的宏观逻辑",
  "- 「板块聚焦」：自动识别材料中涉及的行业板块（如消费电子、新能源、医药、军工、AI等），",
  "  按板块分类组织信息，每个板块用【板块名】标注，列出关键公司/事件/数据",
  "  格式示例：",
  "  【消费电子】xxx公司新品发布，产业链xxx环节变化",
  "  【新能源】xxx数据更新，政策xxx调整",
  "- 如果材料中没有明确的板块分类信息，则按事件/公司直接列举",
  "",
  "每个标题下用精炼中文输出 2-8 行，优先短句和要点，避免空话。",
].join("\n");

const SUMMARY_CHUNK_PROMPT = [
  "请只总结这个分块材料，仍然严格使用固定的 6 个二级标题。",
  "关注：这段时间里反复出现的主线、出现过的关键事件/公司/品种、显著的分歧、需要后续验证的说法。",
  "如果某个标题在本分块没有内容，可以写“无明显新增”。",
].join("\n");

const SUMMARY_MERGE_PROMPT = [
  "请把多个分块摘要合并成一个完整的“单频道今日总结”。",
  "要求：",
  "1. 保留全天主线推进，而不是简单拼接。",
  "2. 把重复表述去重，把同类观点合并。",
  "3. 高频消息很多时，要写清楚今天主要围绕哪些主题反复讨论。",
  "4. 明确列出分歧、口径变化和待验证事项。",
  "5. 仍然严格只输出固定的 6 个二级标题。",
].join("\n");

function formatBeijingLabel(date: Date): string {
  return date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function startOfBeijingDay(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) {
    return new Date(now.getTime() - 12 * 60 * 60 * 1000);
  }
  return new Date(`${year}-${month}-${day}T00:00:00+08:00`);
}

function buildTodayWindow(now = new Date()) {
  const start = startOfBeijingDay(now);
  return {
    start,
    end: now,
    startLabel: formatBeijingLabel(start),
    endLabel: formatBeijingLabel(now),
  };
}

function clip(value: string | null | undefined, limit: number): string {
  const text = normalizeHtmlWhitespace(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function normalizeFingerprint(value: string): string {
  return normalizeHtmlWhitespace(value)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, " ")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .toLowerCase();
}

function buildCompactMessageBlock(row: SummaryMessageRow): string {
  const merged = appendUniqueOcrText(
    row.content,
    row.imagesList.map((image) => image.ocrText),
  );
  const parts = [`[${formatBeijingLabel(row.createdAt)}] ${clip(merged, CONTENT_CLIP)}`];

  const linkNotes = row.links.flatMap((link) => {
    const notes: string[] = [];
    const extracted = clip(link.extractedText, LINK_CLIP);
    if (extracted) notes.push(`${link.urlType || "link"}: ${extracted}`);
    const audioSummary = link.artifacts.find(
      (artifact) => artifact.kind === "audio_summary" && artifact.status === "success" && artifact.content,
    );
    if (audioSummary?.content) {
      notes.push(`audio: ${clip(audioSummary.content, AUDIO_CLIP)}`);
    }
    return notes;
  });

  if (linkNotes.length > 0) {
    parts.push(`线索: ${linkNotes.slice(0, 2).join(" | ")}`);
  }

  return parts.filter(Boolean).join("\n");
}

function scoreCandidate(row: SummaryMessageRow, normalized: string): number {
  const hasOcr = row.imagesList.some((image) => Boolean(image.ocrText?.trim()));
  const extractedLinks = row.links.filter((link) => Boolean(link.extractedText?.trim())).length;
  const audioSummaries = row.links.reduce(
    (sum, link) =>
      sum
      + link.artifacts.filter(
        (artifact) => artifact.kind === "audio_summary" && artifact.status === "success" && Boolean(artifact.content),
      ).length,
    0,
  );

  return normalized.length / 80
    + (hasOcr ? 0.9 : 0)
    + Math.min(extractedLinks, 3) * 0.9
    + Math.min(audioSummaries, 2) * 1.1
    + row.createdAt.getTime() / 1_000_000_000_000;
}

function createCandidates(rows: SummaryMessageRow[]): SummaryCandidate[] {
  return rows
    .map((row) => {
      const block = buildCompactMessageBlock(row).trim();
      if (!block) return null;
      const normalized = normalizeFingerprint(block);
      if (!normalized) return null;
      return {
        row,
        block,
        normalized,
        fingerprint: normalized.slice(0, 260),
        score: scoreCandidate(row, normalized),
      } satisfies SummaryCandidate;
    })
    .filter((candidate): candidate is SummaryCandidate => Boolean(candidate));
}

function dedupeCandidates(candidates: SummaryCandidate[]): SummaryCandidate[] {
  const map = new Map<string, SummaryCandidate>();
  for (const candidate of candidates) {
    const existing = map.get(candidate.fingerprint);
    if (!existing || candidate.score > existing.score) {
      map.set(candidate.fingerprint, candidate);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime(),
  );
}

function buildSamplingPlan(total: number): SummarySamplingPlan {
  if (total <= 80) {
    return { mode: "direct", totalTarget: total, bucketCount: 1, perBucket: total, recentBucketBonus: 0 };
  }
  if (total <= 240) {
    return { mode: "bucketed", totalTarget: 120, bucketCount: 6, perBucket: 18, recentBucketBonus: 3 };
  }
  if (total <= 600) {
    return { mode: "bucketed", totalTarget: 220, bucketCount: 8, perBucket: 26, recentBucketBonus: 4 };
  }
  if (total <= 1_200) {
    return { mode: "bucketed", totalTarget: 320, bucketCount: 10, perBucket: 31, recentBucketBonus: 5 };
  }
  return { mode: "bucketed", totalTarget: 420, bucketCount: 12, perBucket: 34, recentBucketBonus: 6 };
}

function bucketIndexFor(createdAt: Date, start: Date, end: Date, bucketCount: number): number {
  if (bucketCount <= 1) return 0;
  const span = Math.max(end.getTime() - start.getTime(), 1);
  const offset = Math.min(Math.max(createdAt.getTime() - start.getTime(), 0), span - 1);
  return Math.min(bucketCount - 1, Math.floor((offset / span) * bucketCount));
}

function sampleCandidates(
  candidates: SummaryCandidate[],
  plan: SummarySamplingPlan,
  window: ReturnType<typeof buildTodayWindow>,
): SummaryCandidate[] {
  if (plan.mode === "direct") return candidates;

  const buckets = Array.from({ length: plan.bucketCount }, () => [] as SummaryCandidate[]);
  for (const candidate of candidates) {
    buckets[bucketIndexFor(candidate.row.createdAt, window.start, window.end, plan.bucketCount)].push(candidate);
  }

  const picked = new Map<string, SummaryCandidate>();
  for (let index = 0; index < buckets.length; index += 1) {
    const limit = plan.perBucket + (index === buckets.length - 1 ? plan.recentBucketBonus : 0);
    const selected = buckets[index]
      .slice()
      .sort((a, b) => b.score - a.score || b.row.createdAt.getTime() - a.row.createdAt.getTime())
      .slice(0, limit);
    for (const candidate of selected) picked.set(candidate.row.id, candidate);
  }

  if (picked.size < plan.totalTarget) {
    const extras = candidates
      .slice()
      .sort((a, b) => b.score - a.score || b.row.createdAt.getTime() - a.row.createdAt.getTime());
    for (const candidate of extras) {
      if (picked.has(candidate.row.id)) continue;
      picked.set(candidate.row.id, candidate);
      if (picked.size >= plan.totalTarget) break;
    }
  }

  return Array.from(picked.values()).sort(
    (a, b) => a.row.createdAt.getTime() - b.row.createdAt.getTime(),
  );
}

function parseSections(content: string): ChannelTodaySummarySection[] {
  const normalized = content.replace(/\r/g, "").trim();
  if (!normalized) return [];

  const matches = Array.from(normalized.matchAll(/^##\s+(.+)$/gm));
  if (matches.length === 0) {
    return [{ id: "full", title: "今日总结", body: normalized }];
  }

  return matches.map((match, index) => {
    const title = match[1].trim();
    const start = (match.index ?? 0) + match[0].length;
    const end = index + 1 < matches.length ? (matches[index + 1].index ?? normalized.length) : normalized.length;
    const body = normalized.slice(start, end).trim();
    return {
      id: `section-${index + 1}`,
      title,
      body: body || "暂无补充。",
    };
  });
}

function emptySummary(input: {
  channelId: string;
  name: string;
  icon: string | null;
  description: string | null;
  category: string | null;
  window: ReturnType<typeof buildTodayWindow>;
}): ChannelTodaySummary {
  return {
    channelId: input.channelId,
    name: input.name,
    icon: input.icon,
    description: input.description,
    category: input.category,
    found: false,
    content: "",
    sections: [],
    messageCount: 0,
    sampledCount: 0,
    chunkCount: 0,
    windowStartLabel: input.window.startLabel,
    windowEndLabel: input.window.endLabel,
    generatedAt: new Date().toISOString(),
    model: "",
    provider: "",
    disclaimer: SUMMARY_DISCLAIMER,
  };
}

export async function canViewTodayChannelSummary(
  userId: string,
  isVip: boolean,
  channelId: string,
): Promise<boolean> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { category: true, isActive: true },
  });
  if (!channel?.isActive) return false;
  if (channel.category === "research" && isVip) return true;

  const now = new Date();
  const subscription = await prisma.subscription.findFirst({
    where: {
      userId,
      channelId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    select: { id: true },
  });
  return Boolean(subscription);
}

/**
 * 当天的复盘与盘前计划 —— 同样用规则算。
 *
 * 「明日思路」「盘前思路」这类内容说的是明天要怎么做，
 * 和「今天买入 600519」不是一回事。它在 detectTradingSignals 里
 * 会压过盘中买卖动作（见 trading-signal.ts），所以不会混进买卖栏，
 * 单独列一栏，方向一眼可辨。
 */
function buildReviewPlanSection(
  rows: Array<{
    id: string;
    content: string;
    createdAt: Date;
    channel: { name: string; kolNickname?: string | null };
    imagesList: { ocrText: string | null }[];
  }>,
  actions: Map<string, TradingAction>,
): ChannelTodaySummarySection | null {
  const reviews: string[] = [];
  const plans: string[] = [];

  for (const row of rows) {
    const text = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText),
    );
    const action = actions.get(row.id);
    if (!action || !isPlanAction(action)) continue;
    const snippet = text.replace(/\s+/g, " ").trim().slice(0, 70);
    if (!snippet) continue;
    const line = `${row.channel.name}｜${snippet}`;
    if (action === "review") {
      if (!reviews.includes(line)) reviews.push(line);
    } else if (!plans.includes(line)) {
      plans.push(line);
    }
  }

  if (reviews.length === 0 && plans.length === 0) return null;

  const parts: string[] = [];
  if (reviews.length > 0) {
    parts.push(
      `复盘（${reviews.length} 条）\n${reviews.slice(0, 6).map((line) => `· ${line}`).join("\n")}`,
    );
  }
  if (plans.length > 0) {
    parts.push(
      `盘前 / 次日计划（${plans.length} 条）\n${plans.slice(0, 6).map((line) => `· ${line}`).join("\n")}`,
    );
  }

  return {
    id: "review-plans",
    title: "当日复盘与计划",
    body: parts.join("\n\n"),
  };
}

/**
 * 当天的买卖操作 —— 用规则算，不靠模型总结。
 *
 * 群里的买卖多是暗语（"一层"、"加"、"减"、"关注"…），模型总结容易漏、
 * 也容易把"讨论"写成"操作"。所以这一栏直接从当天的消息里确定性提取：
 * 命中买入/卖出信号的原文摘出来，买卖分开列。
 */
function buildTradeActionSection(
  rows: Array<{
    id: string;
    content: string;
    createdAt: Date;
    channel: { name: string; kolNickname?: string | null };
    imagesList: { ocrText: string | null }[];
  }>,
  actions: Map<string, TradingAction>,
): ChannelTodaySummarySection | null {
  const buys: string[] = [];
  const sells: string[] = [];

  for (const row of rows) {
    const text = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText),
    );
    const action = actions.get(row.id);
    if (!action || !isTradeAction(action)) continue;
    const snippet = text.replace(/\s+/g, " ").trim().slice(0, 70);
    if (!snippet) continue;
    const line = `${row.channel.name}｜${snippet}`;
    if (action === "buy") {
      if (!buys.includes(line)) buys.push(line);
    } else if (!sells.includes(line)) {
      sells.push(line);
    }
  }

  if (buys.length === 0 && sells.length === 0) return null;

  const parts: string[] = [];
  if (buys.length > 0) {
    parts.push(
      `买入 / 加仓（${buys.length} 条）\n${buys.slice(0, 8).map((line) => `· ${line}`).join("\n")}`,
    );
  }
  if (sells.length > 0) {
    parts.push(
      `卖出 / 减仓（${sells.length} 条）\n${sells.slice(0, 8).map((line) => `· ${line}`).join("\n")}`,
    );
  }

  return {
    id: "trade-actions",
    title: "当日买卖操作",
    body: parts.join("\n\n"),
  };
}

async function buildTodayChannelSummary(channelId: string): Promise<ChannelTodaySummary> {
  const now = new Date();
  const window = buildTodayWindow(now);
  const rows = await prisma.message.findMany({
    where: {
      channelId,
      createdAt: { gte: window.start, lte: window.end },
      channel: { isActive: true },
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      content: true,
      createdAt: true,
      channel: {
        select: {
          name: true,
          kolNickname: true,
          icon: true,
          description: true,
          category: true,
        },
      },
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
      links: {
        select: {
          url: true,
          urlType: true,
          fetchStatus: true,
          extractedText: true,
          artifacts: {
            where: { kind: "audio_summary" },
            select: { kind: true, status: true, content: true },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
    },
  });

  const channelMeta = rows[0]?.channel
    ?? (await prisma.channel.findUnique({
      where: { id: channelId },
      select: { name: true, icon: true, description: true, category: true },
    }));

  const name = channelMeta?.name ?? "频道";
  const icon = channelMeta?.icon ?? null;
  const description = channelMeta?.description ?? null;
  const category = channelMeta?.category ?? null;

  if (rows.length === 0) {
    return emptySummary({ channelId, name, icon, description, category, window });
  }

  const ledger = await readSignalLedger({
    start: window.start,
    end: window.end,
    channelIds: [channelId],
    actions: ["buy", "sell", "plan", "review"],
  });
  const ledgerActions = new Map<string, TradingAction>(
    ledger.rows.map((row) => [row.id, row.action]),
  );
  // The human override layer sits above the rule ledger. A message the admin
  // reclassified as buy/sell/plan/review must move in this summary too, and a
  // message reclassified as noise must drop out of it.
  const overrides = await readOverrides(rows.map((row) => row.id));
  for (const [messageId, override] of overrides) {
    if (override === "noise") {
      ledgerActions.delete(messageId);
    } else if (
      override === "buy"
      || override === "sell"
      || override === "plan"
      || override === "review"
    ) {
      ledgerActions.set(messageId, override);
    }
  }

  const deduped = dedupeCandidates(createCandidates(rows as SummaryMessageRow[]));
  const sampled = sampleCandidates(deduped, buildSamplingPlan(deduped.length), window);
  const blocks = sampled.map((candidate) => candidate.block);
  if (blocks.length === 0) {
    return emptySummary({ channelId, name, icon, description, category, window });
  }

  const llm = await runMapReduceSummary({
    purpose: "channel_today_summary",
    systemPrompt: SUMMARY_SYSTEM_PROMPT,
    chunkPrompt: SUMMARY_CHUNK_PROMPT,
    mergePrompt: SUMMARY_MERGE_PROMPT,
    blocks,
    chunkMaxChars: CHUNK_MAX_CHARS,
    maxChunkTokens: MAX_CHUNK_TOKENS,
    maxMergeTokens: MAX_MERGE_TOKENS,
    chunkConcurrency: 3,
    temperature: 0.2,
    timeoutMs: LLM_TIMEOUT_MS,
  });

  if (!llm.ok) {
    return {
      ...emptySummary({ channelId, name, icon, description, category, window }),
      messageCount: rows.length,
      sampledCount: sampled.length,
    };
  }

  const narrative = llm.content.trim();
  const tradeSection = buildTradeActionSection(rows, ledgerActions);
  const reviewPlanSection = buildReviewPlanSection(rows, ledgerActions);
  // 买卖栏放最前面 —— 它是当天最该被看到的信息。
  // 复盘/计划排第二 —— 它说的是明天，和已成交的操作要分开看。
  const leading = [tradeSection, reviewPlanSection].filter(
    (section): section is ChannelTodaySummarySection => Boolean(section),
  );
  const content = leading.length > 0
    ? `${leading.map((section) => `## ${section.title}\n${section.body}`).join("\n\n")}\n\n${narrative}`
    : narrative;
  return {
    channelId,
    name,
    icon,
    description,
    category,
    found: Boolean(content),
    content,
    sections: [...leading, ...parseSections(narrative)],
    messageCount: rows.length,
    sampledCount: sampled.length,
    chunkCount: llm.chunkCount,
    windowStartLabel: window.startLabel,
    windowEndLabel: window.endLabel,
    generatedAt: new Date().toISOString(),
    model: llm.model,
    provider: llm.provider,
    disclaimer: SUMMARY_DISCLAIMER,
  };
}

function currentBucketLabel(now = new Date()): string {
  const bucket = Math.floor(now.getUTCMinutes() / 10);
  return `${now.toISOString().slice(0, 13)}:${bucket}`;
}

class SummarySoftFail extends Error {
  constructor(public result: ChannelTodaySummary) {
    super("channel_today_summary_soft_fail");
  }
}

export async function getTodayChannelSummary(channelId: string): Promise<ChannelTodaySummary> {
  const now = new Date();
  const dateKey = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  // The summary is derived from the signal ledger plus human overrides, so the
  // cache identity must include the rule version, the channel context version,
  // and the override stamp. Without them an override or rule upgrade would keep
  // serving the previous summary until the 10-minute bucket rolls over.
  const [readyVersion, channelContext, overrideStamp] = await Promise.all([
    resolveReadySignalLedgerVersion(),
    prisma.channel.findUnique({
      where: { id: channelId },
      select: { signalContextVersion: true },
    }),
    overrideVersionStamp(),
  ]);
  const cacheKey = `ai:channel-today-summary:v2:${dateKey}:${currentBucketLabel(now)}:${channelId}:${readyVersion.ruleVersion}:${readyVersion.ready ? 1 : 0}:${channelContext?.signalContextVersion ?? 0}:${overrideStamp}`;

  try {
    return await cachedJson(cacheKey, SUMMARY_CACHE_TTL_SECONDS, async () => {
      const result = await buildTodayChannelSummary(channelId);
      if (!result.found) throw new SummarySoftFail(result);
      return result;
    });
  } catch (error) {
    if (error instanceof SummarySoftFail) return error.result;
    throw error;
  }
}
