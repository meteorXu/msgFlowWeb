import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import type { LLMResult } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { buildChannelDigestMessages } from "@/lib/personal-digest-prompt";
import { PERSONAL_DIGEST_WINDOW_HOURS } from "@/lib/personal-digest-constants";

/**
 * AI 个性化贴身简报 —— 按频道分批、渐进式编排层。
 *   - listDigestChannels:列出用户订阅且近 15 小时有内容的频道(无 LLM,秒回),驱动前端骨架。
 *   - getChannelDigest:单频道近 15 小时内容 → LLM 1-2 句摘要;只喂一个频道,prompt 小、单次快、不超时。
 *     按 (channelId, 小时) 缓存,所有订阅该频道的用户共享,极大省调用。
 * 合规:只聚合呈现观点,固定附免责。
 */
export const DIGEST_DISCLAIMER =
  "本简报仅聚合呈现你订阅频道的公开观点,不构成任何投资建议。市场有风险,决策需独立判断。";

/** 用于卡片渲染(前端把逐频道结果拼成此结构)。 */
export interface PersonalDigest {
  date: string;
  windowLabel: string;
  found: boolean;
  overall: string;
  channels: { name: string; summary: string }[];
  subscribedCount: number;
  asOf: string;
  disclaimer: string;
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
  summary: string;
  found: boolean;
}

const CHANNEL_CACHE_TTL_SECONDS = 60 * 60;
const PER_CHANNEL_MSGS = 40;
const MAX_MATERIAL_CHARS = 4_000; // 单频道材料上限:小 prompt,单次 LLM 快
const LLM_TIMEOUT_MS = 25_000;
const CHANNEL_DEADLINE_MS = 40_000; // 单频道整体硬时限,超时友好降级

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
  });
}

function digestWindow(now = new Date()) {
  const start = new Date(now.getTime() - PERSONAL_DIGEST_WINDOW_HOURS * 3_600_000);
  return {
    start,
    end: now,
    label: `过去 ${PERSONAL_DIGEST_WINDOW_HOURS} 小时(${formatBeijingDateTime(start)}-${formatBeijingDateTime(now)})`,
  };
}

async function activeSubscribedChannelIds(userId: string): Promise<string[]> {
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { channelId: true },
  });
  return subs.map((s) => s.channelId);
}

/** 用户是否有该频道的有效订阅(渐进式单频道接口的鉴权)。 */
export async function isSubscribedToChannel(userId: string, channelId: string): Promise<boolean> {
  const now = new Date();
  const sub = await prisma.subscription.findFirst({
    where: { userId, channelId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { id: true },
  });
  return Boolean(sub);
}

/** 列出近 15 小时有内容的订阅频道,按窗口内条数降序。无 LLM。 */
export async function listDigestChannels(userId: string): Promise<DigestChannelList> {
  const now = new Date();
  const date = beijingDate(now);
  const asOf = now.toISOString();
  const window = digestWindow(now);
  const channelIds = await activeSubscribedChannelIds(userId);
  if (channelIds.length === 0) {
    return { date, windowLabel: window.label, subscribedCount: 0, channels: [], asOf, disclaimer: DIGEST_DISCLAIMER };
  }

  const grouped = await prisma.message.groupBy({
    by: ["channelId"],
    where: { channelId: { in: channelIds }, createdAt: { gte: window.start }, channel: { isActive: true } },
    _count: { _all: true },
  });
  if (grouped.length === 0) {
    return { date, windowLabel: window.label, subscribedCount: channelIds.length, channels: [], asOf, disclaimer: DIGEST_DISCLAIMER };
  }

  const names = await prisma.channel.findMany({
    where: { id: { in: grouped.map((g) => g.channelId) } },
    select: { id: true, name: true },
  });
  const nameById = new Map(names.map((n) => [n.id, n.name]));

  const stars = await prisma.channelStar.findMany({
    where: { userId, channelId: { in: grouped.map((g) => g.channelId) } },
    select: { channelId: true },
  });
  const starredIds = new Set(stars.map((s) => s.channelId));

  const channels: DigestChannelRef[] = grouped
    .map((g) => ({ channelId: g.channelId, name: nameById.get(g.channelId) ?? "频道", count: g._count._all }))
    .map((channel) => ({ ...channel, isStarred: starredIds.has(channel.channelId) }))
    .sort((a, b) => b.count - a.count);

  return { date, windowLabel: window.label, subscribedCount: channelIds.length, channels, asOf, disclaimer: DIGEST_DISCLAIMER };
}

async function gatherChannelMaterial(channelId: string, since: Date): Promise<{ name: string; material: string; msgCount: number }> {
  const rows = await prisma.message.findMany({
    where: { channelId, createdAt: { gte: since }, channel: { isActive: true } },
    orderBy: { createdAt: "desc" },
    take: PER_CHANNEL_MSGS,
    select: {
      content: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });
  const name = rows[0]?.channel.name ?? "频道";
  const texts = rows
    .map((r) =>
      appendUniqueOcrText(r.content, r.imagesList.map((i) => i.ocrText).filter((t): t is string => Boolean(t)))
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .map((t) => `- ${t.slice(0, 200)}`);
  let material = texts.join("\n");
  if (material.length > MAX_MATERIAL_CHARS) material = material.slice(0, MAX_MATERIAL_CHARS);
  return { name, material, msgCount: rows.length };
}

class ChannelDigestSoftFail extends Error {
  constructor(public result: ChannelDigest) {
    super("channel_digest_soft_fail");
  }
}

async function buildChannelDigest(channelId: string, window: ReturnType<typeof digestWindow>): Promise<ChannelDigest> {
  const { name, material, msgCount } = await gatherChannelMaterial(channelId, window.start);
  if (msgCount === 0 || !material) {
    return { channelId, name, windowLabel: window.label, summary: "", found: false };
  }

  const deadline = new Promise<LLMResult>((resolve) =>
    setTimeout(
      () => resolve({ ok: false, error: "channel_digest_deadline", model: "", provider: "minimax", latencyMs: CHANNEL_DEADLINE_MS }),
      CHANNEL_DEADLINE_MS,
    ),
  );
  const llm = await Promise.race([
    callLLM({
      messages: buildChannelDigestMessages(window.label, name, material),
      purpose: "personal_digest_channel",
      maxTokens: 360,
      temperature: 0.4,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
    deadline,
  ]);
  if (!llm.ok) return { channelId, name, windowLabel: window.label, summary: "", found: false };

  const summary = llm.content.replace(/\s+/g, " ").trim().slice(0, 300);
  return { channelId, name, windowLabel: window.label, summary, found: Boolean(summary) };
}

/** 单频道摘要,按 (channelId, 小时) 缓存(跨用户共享);失败 soft-fail 不缓存。 */
export async function getChannelDigest(channelId: string): Promise<ChannelDigest> {
  const now = new Date();
  const window = digestWindow(now);
  const hourBucket = now.toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:digest-channel:v2:${PERSONAL_DIGEST_WINDOW_HOURS}h:${channelId}:${hourBucket}`, CHANNEL_CACHE_TTL_SECONDS, async () => {
      const r = await buildChannelDigest(channelId, window);
      if (!r.found) throw new ChannelDigestSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof ChannelDigestSoftFail) return err.result;
    throw err;
  }
}
