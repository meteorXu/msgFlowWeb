import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import type { LLMResult } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { buildChannelDigestMessages } from "@/lib/personal-digest-prompt";
import { PERSONAL_DIGEST_WINDOW_HOURS } from "@/lib/personal-digest-constants";

export const DIGEST_DISCLAIMER =
  "本简报仅聚合呈现你订阅频道的公开观点，不构成任何投资建议。市场有风险，决策需独立判断。";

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

export type DigestWindowScope = "recent" | "today";

const CHANNEL_CACHE_TTL_SECONDS = 60 * 60;
const PER_CHANNEL_MSGS = 40;
const MAX_MATERIAL_CHARS = 4_000;
const LLM_TIMEOUT_MS = 25_000;
const CHANNEL_DEADLINE_MS = 40_000;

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
      channel: { isActive: true },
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
): Promise<{ name: string; material: string; msgCount: number }> {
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
    .map((row) =>
      appendUniqueOcrText(
        row.content,
        row.imagesList.map((item) => item.ocrText).filter((text): text is string => Boolean(text)),
      )
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .map((text) => `- ${text.slice(0, 200)}`);

  let material = texts.join("\n");
  if (material.length > MAX_MATERIAL_CHARS) material = material.slice(0, MAX_MATERIAL_CHARS);
  return { name, material, msgCount: rows.length };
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
  const { name, material, msgCount } = await gatherChannelMaterial(channelId, window.start);
  if (msgCount === 0 || !material) {
    return { channelId, name, windowLabel: window.label, summary: "", found: false };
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
      maxTokens: 360,
      temperature: 0.4,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
    deadline,
  ]);

  if (!llm.ok) {
    return { channelId, name, windowLabel: window.label, summary: "", found: false };
  }

  const summary = llm.content.replace(/\s+/g, " ").trim().slice(0, 300);
  return { channelId, name, windowLabel: window.label, summary, found: Boolean(summary) };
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
    return await cachedJson(`ai:digest-channel:v2:${scopeCacheKey}:${channelId}`, CHANNEL_CACHE_TTL_SECONDS, async () => {
      const result = await buildChannelDigest(channelId, window);
      if (!result.found) throw new ChannelDigestSoftFail(result);
      return result;
    });
  } catch (err) {
    if (err instanceof ChannelDigestSoftFail) return err.result;
    throw err;
  }
}
