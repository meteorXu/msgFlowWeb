import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import type { LLMResult, LLMMessage } from "@/lib/llm";
import { rollingLast24HoursWindow } from "@/lib/report-window";
import { buildResearchMessageBlock, type ResearchDigestMessageRow } from "@/lib/research-digest-materials";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

/**
 * 智库「分频道摘要」—— 按频道分批、渐进式编排层(对标 personal-digest)。
 *   - listResearchDigestChannels:列出近24h有内容的研究频道(无 LLM,秒回)。
 *   - getResearchChannelDigest:单频道近24h内容 → LLM 2-4 句摘要;只喂一个频道,prompt 小、单次快。
 *     按 (channelId, 小时) 缓存,所有 VIP 共享,省调用。
 * 取代旧的"把整段分频道摘要塞进一次 map-reduce 再用正则解析"(解析脆、频道名常丢成"信源")。
 */
export interface ResearchDigestChannelRef {
  channelId: string;
  name: string;
  icon: string | null;
  count: number;
}

export interface ResearchChannelDigestList {
  windowStartLabel: string;
  windowEndLabel: string;
  channels: ResearchDigestChannelRef[];
}

export interface ResearchChannelDigest {
  channelId: string;
  name: string;
  icon: string | null;
  summary: string;
  found: boolean;
}

const CACHE_TTL_SECONDS = 60 * 60;
const LOW_FREQ_DIRECT_LIMIT = 40;
const HIGH_FREQ_CANDIDATE_LIMIT = 320;
const MAX_MATERIAL_CHARS = 6_000;
const HIGH_FREQ_MAX_MATERIAL_CHARS = 8_000;
const LLM_TIMEOUT_MS = 25_000;
const DEADLINE_MS = 40_000;

export type ResearchChannelDigestMessageRow = ResearchDigestMessageRow & {
  channel: { name: string; icon: string | null };
};

export interface DigestCandidate {
  row: ResearchChannelDigestMessageRow;
  block: string;
  normalized: string;
  fingerprint: string;
  score: number;
}

export interface SamplingPlan {
  mode: "direct" | "bucketed";
  candidateLimit: number;
  bucketCount: number;
  perBucket: number;
  recentBucketBonus: number;
  maxMaterialChars: number;
  totalTarget: number;
}

const SYSTEM_PROMPT = `你是"海鲸"智库的研究助手,服务对象是 VIP 用户。
只根据**这一个研究频道**最近 24 小时的内容(含研报/纪要/链接提取/音频摘要),提炼这个信源近期在讲什么。

## 合规红线
1. 只**聚合呈现这个信源的观点/线索/事件**,绝不给买卖建议、目标价、涨跌预测。
2. 不得出现"建议买/卖""必涨/必跌"等。
3. 忠于原始内容,不编造;并指出该信源口径偏调研/渠道时需交叉验证。

## 输出
只输出 2-4 句中文摘要纯文本(可点出涉及的主线/题材/个股与关键事件),不要 JSON、不要 markdown、不要频道名前缀。`;

export function buildResearchChannelDigestMessages(channelName: string, material: string): LLMMessage[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `研究频道:${channelName}\n\n以下是该频道最近 24 小时的内容:\n\n${material}\n\n请用 2-4 句总结这个信源近期的重点。只聚合呈现观点,绝不荐股或预测。只输出摘要纯文本。`,
    },
  ];
}

function normalizeDigestText(value: string): string {
  return normalizeHtmlWhitespace(value)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, " ")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, " ")
    .replace(/messageid=\w+/gi, " ")
    .replace(/[【】\[\]（）()<>“”"'`~!@#$%^&*_+=|\\/:;，。！？、；\s-]+/g, "")
    .toLowerCase();
}

function countAudioSummaries(row: ResearchChannelDigestMessageRow): number {
  return row.links.reduce(
    (sum, link) => sum + link.artifacts.filter((artifact) => artifact.kind === "audio_summary" && artifact.status === "success").length,
    0,
  );
}

function scoreDigestRow(row: ResearchChannelDigestMessageRow, normalized: string): number {
  const mergedLength = Math.min(normalized.length, 400) * 0.01;
  const hasOcr = row.imagesList.some((image) => Boolean(image.ocrText?.trim()));
  const extractedCount = row.links.filter((link) => Boolean(link.extractedText?.trim())).length;
  const audioSummaryCount = countAudioSummaries(row);
  const recencyBoost = row.createdAt.getTime() / 1_000_000_000_000;
  return mergedLength
    + (hasOcr ? 1.2 : 0)
    + Math.min(row.links.length, 3) * 0.9
    + Math.min(extractedCount, 3) * 0.8
    + Math.min(audioSummaryCount, 2) * 0.7
    + recencyBoost;
}

function fingerprintDigestRow(normalized: string): string {
  if (normalized.length === 0) return "";
  return normalized.slice(0, 220);
}

export function buildSamplingPlan(msgCount: number): SamplingPlan {
  if (msgCount <= LOW_FREQ_DIRECT_LIMIT) {
    return {
      mode: "direct",
      candidateLimit: LOW_FREQ_DIRECT_LIMIT,
      bucketCount: 1,
      perBucket: LOW_FREQ_DIRECT_LIMIT,
      recentBucketBonus: 0,
      maxMaterialChars: MAX_MATERIAL_CHARS,
      totalTarget: LOW_FREQ_DIRECT_LIMIT,
    };
  }

  if (msgCount <= 120) {
    return {
      mode: "bucketed",
      candidateLimit: 120,
      bucketCount: 4,
      perBucket: 3,
      recentBucketBonus: 2,
      maxMaterialChars: MAX_MATERIAL_CHARS,
      totalTarget: 14,
    };
  }

  if (msgCount <= 300) {
    return {
      mode: "bucketed",
      candidateLimit: 220,
      bucketCount: 6,
      perBucket: 3,
      recentBucketBonus: 2,
      maxMaterialChars: HIGH_FREQ_MAX_MATERIAL_CHARS,
      totalTarget: 20,
    };
  }

  return {
    mode: "bucketed",
    candidateLimit: HIGH_FREQ_CANDIDATE_LIMIT,
    bucketCount: 8,
    perBucket: 3,
    recentBucketBonus: 3,
    maxMaterialChars: HIGH_FREQ_MAX_MATERIAL_CHARS,
    totalTarget: 27,
  };
}

function createDigestCandidates(rows: ResearchChannelDigestMessageRow[]): DigestCandidate[] {
  return rows
    .map((row) => {
      const block = buildResearchMessageBlock(row).trim();
      if (!block) return null;
      const normalized = normalizeDigestText(block);
      if (!normalized) return null;
      return {
        row,
        block,
        normalized,
        fingerprint: fingerprintDigestRow(normalized),
        score: scoreDigestRow(row, normalized),
      } satisfies DigestCandidate;
    })
    .filter((candidate): candidate is DigestCandidate => Boolean(candidate));
}

export function dedupeDigestCandidates(candidates: DigestCandidate[]): DigestCandidate[] {
  const byFingerprint = new Map<string, DigestCandidate>();
  for (const candidate of candidates) {
    const key = candidate.fingerprint || `${candidate.row.id}:${candidate.row.createdAt.toISOString()}`;
    const existing = byFingerprint.get(key);
    if (!existing || candidate.score > existing.score) {
      byFingerprint.set(key, candidate);
    }
  }
  return Array.from(byFingerprint.values()).sort(
    (a, b) => b.row.createdAt.getTime() - a.row.createdAt.getTime(),
  );
}

function bucketIndexFor(createdAt: Date, start: Date, end: Date, bucketCount: number): number {
  if (bucketCount <= 1) return 0;
  const span = Math.max(end.getTime() - start.getTime(), 1);
  const offset = Math.min(Math.max(createdAt.getTime() - start.getTime(), 0), span - 1);
  return Math.min(bucketCount - 1, Math.floor((offset / span) * bucketCount));
}

export function sampleResearchDigestCandidates(
  candidates: DigestCandidate[],
  plan: SamplingPlan,
  window: { start: Date; end: Date },
): DigestCandidate[] {
  if (plan.mode === "direct") {
    return candidates
      .slice()
      .sort((a, b) => b.row.createdAt.getTime() - a.row.createdAt.getTime())
      .slice(0, plan.totalTarget);
  }

  const buckets = Array.from({ length: plan.bucketCount }, () => [] as DigestCandidate[]);
  for (const candidate of candidates) {
    buckets[bucketIndexFor(candidate.row.createdAt, window.start, window.end, plan.bucketCount)].push(candidate);
  }

  const picked = new Map<string, DigestCandidate>();
  for (let index = 0; index < buckets.length; index++) {
    const limit = plan.perBucket + (index === buckets.length - 1 ? plan.recentBucketBonus : 0);
    const chosen = buckets[index]
      .slice()
      .sort((a, b) => b.score - a.score || b.row.createdAt.getTime() - a.row.createdAt.getTime())
      .slice(0, limit);
    for (const candidate of chosen) picked.set(candidate.row.id, candidate);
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

function joinBlocksWithinLimit(candidates: DigestCandidate[], maxChars: number): string {
  const parts: string[] = [];
  let total = 0;
  for (const candidate of candidates) {
    const block = candidate.block.trim();
    if (!block) continue;
    const nextLength = total === 0 ? block.length : total + 2 + block.length;
    if (nextLength > maxChars) {
      if (parts.length === 0) {
        return block.slice(0, maxChars);
      }
      break;
    }
    parts.push(block);
    total = nextLength;
  }
  return parts.join("\n\n");
}

export async function isResearchChannel(channelId: string): Promise<boolean> {
  const ch = await prisma.channel.findFirst({
    where: { id: channelId, isActive: true, category: "research" },
    select: { id: true },
  });
  return Boolean(ch);
}

/** 列出近 24h 有内容的研究频道,按条数降序。无 LLM。 */
export async function listResearchDigestChannels(): Promise<ResearchChannelDigestList> {
  const window = rollingLast24HoursWindow();
  const channels = await prisma.channel.findMany({
    where: { isActive: true, category: "research" },
    select: { id: true, name: true, icon: true },
  });
  if (channels.length === 0) {
    return { windowStartLabel: window.startLabel, windowEndLabel: window.endLabel, channels: [] };
  }

  const grouped = await prisma.message.groupBy({
    by: ["channelId"],
    where: { channelId: { in: channels.map((c) => c.id) }, createdAt: { gte: window.start, lte: window.end } },
    _count: { _all: true },
  });
  const countById = new Map(grouped.map((g) => [g.channelId, g._count._all]));

  const refs: ResearchDigestChannelRef[] = channels
    .map((c) => ({ channelId: c.id, name: c.name, icon: c.icon, count: countById.get(c.id) ?? 0 }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);

  return { windowStartLabel: window.startLabel, windowEndLabel: window.endLabel, channels: refs };
}

export async function gatherResearchChannelDigestMaterial(
  channelId: string,
): Promise<{ name: string; icon: string | null; material: string; msgCount: number }> {
  const window = rollingLast24HoursWindow();
  const msgCount = await prisma.message.count({
    where: { channelId, createdAt: { gte: window.start, lte: window.end } },
  });
  if (msgCount === 0) {
    return { name: "研究频道", icon: null, material: "", msgCount: 0 };
  }
  const plan = buildSamplingPlan(msgCount);
  const rows = await prisma.message.findMany({
    where: { channelId, createdAt: { gte: window.start, lte: window.end } },
    orderBy: { createdAt: "desc" },
    take: plan.candidateLimit,
    select: {
      id: true,
      content: true,
      createdAt: true,
      channel: { select: { name: true, icon: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      links: {
        select: {
          id: true,
          url: true,
          urlType: true,
          fetchStatus: true,
          extractedText: true,
          artifacts: {
            where: { kind: "audio_summary" },
            select: { kind: true, status: true, content: true, errorMessage: true },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
    },
  });
  const name = rows[0]?.channel.name ?? "研究频道";
  const icon = rows[0]?.channel.icon ?? null;
  const deduped = dedupeDigestCandidates(createDigestCandidates(rows));
  const sampled = sampleResearchDigestCandidates(deduped, plan, window);
  const material = joinBlocksWithinLimit(sampled, plan.maxMaterialChars);
  return { name, icon, material, msgCount };
}

class ChannelDigestSoftFail extends Error {
  constructor(public result: ResearchChannelDigest) {
    super("research_channel_digest_soft_fail");
  }
}

async function build(channelId: string): Promise<ResearchChannelDigest> {
  const { name, icon, material, msgCount } = await gatherResearchChannelDigestMaterial(channelId);
  if (msgCount === 0 || !material) {
    return { channelId, name, icon, summary: "", found: false };
  }

  const deadline = new Promise<LLMResult>((resolve) =>
    setTimeout(
      () => resolve({ ok: false, error: "research_channel_digest_deadline", model: "", provider: "openai", latencyMs: DEADLINE_MS }),
      DEADLINE_MS,
    ),
  );
  const llm = await Promise.race([
    callLLM({
      messages: buildResearchChannelDigestMessages(name, material),
      purpose: "research_channel_digest",
      maxTokens: 500,
      temperature: 0.35,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
    deadline,
  ]);
  if (!llm.ok) return { channelId, name, icon, summary: "", found: false };

  const summary = llm.content.replace(/\s+/g, " ").trim().slice(0, 600);
  return { channelId, name, icon, summary, found: Boolean(summary) };
}

/** 单频道摘要,按 (channelId, 小时) 缓存(VIP 共享);失败 soft-fail 不缓存。 */
export async function getResearchChannelDigest(channelId: string): Promise<ResearchChannelDigest> {
  const hourBucket = new Date().toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:research-channel-digest:v1:${channelId}:${hourBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await build(channelId);
      if (!r.found) throw new ChannelDigestSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof ChannelDigestSoftFail) return err.result;
    throw err;
  }
}
