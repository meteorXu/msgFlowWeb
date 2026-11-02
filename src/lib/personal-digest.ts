import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import type { LLMResult } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import {
  buildChannelDigestMessages,
  parseChannelDigestOutput,
  type DigestAttitude,
  type DigestEvidence,
  type DigestEvidenceSource,
} from "@/lib/personal-digest-prompt";
import { PERSONAL_DIGEST_WINDOW_HOURS } from "@/lib/personal-digest-constants";
import { excludeNewsRelation, regularChannelRelation } from "@/lib/channel-category";

export const DIGEST_DISCLAIMER =
  "本简报仅聚合呈现你订阅频道的公开观点，不构成任何投资建议。市场有风险，决策需独立判断。";

export interface PersonalDigest {
  date: string;
  windowLabel: string;
  found: boolean;
  overall: string;
  channels: PersonalDigestChannelView[];
  subscribedCount: number;
  asOf: string;
  disclaimer: string;
}

export interface PersonalDigestChannelView {
  channelId: string;
  name: string;
  coreView: string;
  attitude: DigestAttitude;
  evidence: DigestEvidence[];
  sourceMessageCount: number;
  inputTokens: number;
}

export interface DigestChannelRef {
  channelId: string;
  name: string;
  count: number;
  isStarred: boolean;
}

export interface DigestChannelList {
  date: string;
  windowLabel: string;
  subscribedCount: number;
  channels: DigestChannelRef[];
  asOf: string;
  disclaimer: string;
}

export interface ChannelDigest {
  channelId: string;
  name: string;
  windowLabel: string;
  coreView: string;
  attitude: DigestAttitude;
  evidence: DigestEvidence[];
  sourceMessageCount: number;
  inputTokens: number;
  found: boolean;
}

export type DigestWindowScope = "recent" | "today";

const CHANNEL_CACHE_TTL_SECONDS = 60 * 60;
const DEFAULT_PER_CHANNEL_MSGS = 500;
const DEFAULT_MAX_MATERIAL_CHARS = 120_000;
const LLM_TIMEOUT_MS = 25_000;
const CHANNEL_DEADLINE_MS = 40_000;

function positiveEnvInt(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function channelMaterialLimits() {
  return {
    messages: positiveEnvInt("DIGEST_MAX_CHANNEL_MESSAGES", DEFAULT_PER_CHANNEL_MSGS),
    chars: positiveEnvInt("DIGEST_MAX_CHANNEL_CHARS", DEFAULT_MAX_MATERIAL_CHARS),
  };
}

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function formatBeijingDateTime(d: Date): string {
  return d.toLocaleString("zh-CN", {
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
    return new Date(now.getTime() - PERSONAL_DIGEST_WINDOW_HOURS * 3_600_000);
  }
  return new Date(`${year}-${month}-${day}T00:00:00+08:00`);
}

function digestWindow(now = new Date(), scope: DigestWindowScope = "recent") {
  const start =
    scope === "today"
      ? startOfBeijingDay(now)
      : new Date(now.getTime() - PERSONAL_DIGEST_WINDOW_HOURS * 3_600_000);
  return {
    start,
    end: now,
    label:
      scope === "today"
        ? `今天(${formatBeijingDateTime(start)}-${formatBeijingDateTime(now)})`
        : `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时(${formatBeijingDateTime(start)}-${formatBeijingDateTime(now)})`,
  };
}

export function parseDigestWindowScope(value: string | null | undefined): DigestWindowScope {
  return value === "today" ? "today" : "recent";
}

async function activeSubscribedChannelIds(userId: string): Promise<string[]> {
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { channelId: true },
  });
  return subs.map((s) => s.channelId);
}

export async function isSubscribedToChannel(userId: string, channelId: string): Promise<boolean> {
  const now = new Date();
  const sub = await prisma.subscription.findFirst({
    where: { userId, channelId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { id: true },
  });
  return Boolean(sub);
}

export async function listDigestChannels(
  userId: string,
  scope: DigestWindowScope = "recent",
): Promise<DigestChannelList> {
  const now = new Date();
  const date = beijingDate(now);
  const asOf = now.toISOString();
  const window = digestWindow(now, scope);
  const channelIds = await activeSubscribedChannelIds(userId);
  if (channelIds.length === 0) {
    return {
      date,
      windowLabel: window.label,
      subscribedCount: 0,
      channels: [],
      asOf,
      disclaimer: DIGEST_DISCLAIMER,
    };
  }

  const grouped = await prisma.message.groupBy({
    by: ["channelId"],
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: window.start },
      channel: { isActive: true, ...regularChannelRelation },
    },
    _count: { _all: true },
  });

  if (grouped.length === 0) {
    return {
      date,
      windowLabel: window.label,
      subscribedCount: channelIds.length,
      channels: [],
      asOf,
      disclaimer: DIGEST_DISCLAIMER,
    };
  }

  const names = await prisma.channel.findMany({
    where: { id: { in: grouped.map((g) => g.channelId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(names.map((item) => [item.id, item.name]));

  const stars = await prisma.channelStar.findMany({
    where: { userId, channelId: { in: grouped.map((g) => g.channelId) } },
    select: { channelId: true },
  });
  const starredIds = new Set(stars.map((item) => item.channelId));

  const channels: DigestChannelRef[] = grouped
    .map((group) => ({
      channelId: group.channelId,
      name: nameById.get(group.channelId) ?? "频道",
      count: group._count._all,
      isStarred: starredIds.has(group.channelId),
    }))
    .sort((a, b) => b.count - a.count);

  return {
    date,
    windowLabel: window.label,
    subscribedCount: channelIds.length,
    channels,
    asOf,
    disclaimer: DIGEST_DISCLAIMER,
  };
}

async function gatherChannelMaterial(
  channelId: string,
  since: Date,
): Promise<{ name: string; material: string; sources: DigestEvidenceSource[]; msgCount: number }> {
  const limits = channelMaterialLimits();
  const rows = await prisma.message.findMany({
    where: { channelId, createdAt: { gte: since }, channel: { isActive: true } },
    orderBy: { createdAt: "desc" },
    take: limits.messages,
    select: {
      feishuMsgId: true,
      createdAt: true,
      content: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });

  const name = rows[0]?.channel.name ?? "频道";
  const entries = rows.flatMap((row) => {
      const text = appendUniqueOcrText(
        row.content,
        row.imagesList.map((item) => item.ocrText).filter((text): text is string => Boolean(text)),
      )
        .replace(/[ \t]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (!text) return [];
      const createdAt = row.createdAt.toISOString();
      return [{
        text: `- [${createdAt}] [message_id=${row.feishuMsgId}]\n${text}`,
        source: { messageId: row.feishuMsgId, createdAt, content: text },
      }];
    });

  const selected: string[] = [];
  const sources: DigestEvidenceSource[] = [];
  let materialLength = 0;
  for (const entry of entries) {
    const text = entry.text;
    const separatorLength = selected.length > 0 ? 1 : 0;
    if (materialLength + separatorLength + text.length <= limits.chars) {
      selected.push(text);
      materialLength += separatorLength + text.length;
      sources.push(entry.source);
      continue;
    }

    const remaining = limits.chars - materialLength - separatorLength;
    if (remaining > 80) {
      const headerLength = `- [${entry.source.createdAt}] [message_id=${entry.source.messageId}]\n`.length;
      const visibleContent = text.slice(0, remaining).slice(headerLength);
      if (visibleContent) sources.push({ ...entry.source, content: visibleContent });
      selected.push(`${text.slice(0, remaining)}\n[本频道材料达到输入预算，后续消息未展开]`);
    }
    break;
  }

  const material = selected.join("\n");
  return { name, material, sources, msgCount: rows.length };
}

class ChannelDigestSoftFail extends Error {
  constructor(public result: ChannelDigest) {
    super("channel_digest_soft_fail");
  }
}

async function buildChannelDigest(
  channelId: string,
  window: ReturnType<typeof digestWindow>,
): Promise<ChannelDigest> {
  const { name, material, sources, msgCount } = await gatherChannelMaterial(channelId, window.start);
  if (msgCount === 0 || !material || sources.length === 0) {
    return {
      channelId,
      name,
      windowLabel: window.label,
      coreView: "",
      attitude: "中性",
      evidence: [],
      sourceMessageCount: 0,
      inputTokens: 0,
      found: false,
    };
  }

  const deadline = new Promise<LLMResult>((resolve) =>
    setTimeout(
      () =>
        resolve({
          ok: false,
          error: "channel_digest_deadline",
          model: "",
          provider: "openai",
          latencyMs: CHANNEL_DEADLINE_MS,
        }),
      CHANNEL_DEADLINE_MS,
    ),
  );

  const llm = await Promise.race([
    callLLM({
      messages: buildChannelDigestMessages(window.label, name, material),
      purpose: "personal_digest_channel",
      maxTokens: 900,
      temperature: 0.4,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
    deadline,
  ]);

  if (!llm.ok) {
    return {
      channelId,
      name,
      windowLabel: window.label,
      coreView: "",
      attitude: "中性",
      evidence: [],
      sourceMessageCount: sources.length,
      inputTokens: 0,
      found: false,
    };
  }

  const analysis = parseChannelDigestOutput(llm.content, sources);
  if (!analysis) {
    return {
      channelId,
      name,
      windowLabel: window.label,
      coreView: "",
      attitude: "中性",
      evidence: [],
      sourceMessageCount: sources.length,
      inputTokens: llm.inputTokens,
      found: false,
    };
  }

  return {
    channelId,
    name,
    windowLabel: window.label,
    ...analysis,
    sourceMessageCount: sources.length,
    inputTokens: llm.inputTokens,
    found: true,
  };
}

/**
 * 该频道是否属于「KOL 观点摘要」口径。
 *
 * 智库(research)与 7×24(news)是两类特殊频道：
 * 它们的观点由各自的专属页面承载，不应混进 KOL 频道摘要。
 * 列表口径用 regularChannelRelation，单条入口也必须用同一套判断 ——
 * 否则用户知道 channelId 就能绕过列表直接拿到摘要。
 */
export async function isKolDigestChannel(channelId: string): Promise<boolean> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { isActive: true, isListed: true, category: true },
  });
  if (!channel || !channel.isActive || !channel.isListed) return false;
  return channel.category === null;
}

export async function getChannelDigest(
  channelId: string,
  scope: DigestWindowScope = "recent",
): Promise<ChannelDigest> {
  const now = new Date();
  const window = digestWindow(now, scope);
  const hourBucket = now.toISOString().slice(0, 13);
  const scopeCacheKey =
    scope === "today" ? `today:${beijingDate(now)}` : `${PERSONAL_DIGEST_WINDOW_HOURS}h:${hourBucket}`;

  try {
    return await cachedJson(`ai:digest-channel:v3:${scopeCacheKey}:${channelId}`, CHANNEL_CACHE_TTL_SECONDS, async () => {
      const result = await buildChannelDigest(channelId, window);
      if (!result.found) throw new ChannelDigestSoftFail(result);
      return result;
    });
  } catch (err) {
    if (err instanceof ChannelDigestSoftFail) return err.result;
    throw err;
  }
}
