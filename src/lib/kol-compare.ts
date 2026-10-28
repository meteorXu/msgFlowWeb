import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import {
  appendKolSourceMessage,
  buildKolChannelMessages,
  buildKolComparisonMessages,
  parseKolChannelOutput,
  parseKolComparisonOutput,
  type KolAttitude,
  type KolEvidence,
  type KolMaterialSelection,
} from "@/lib/kol-compare-core";

export const KOL_COMPARE_DISCLAIMER =
  "本内容仅整理频道公开观点，不构成投资建议。市场有风险，决策需独立判断。";

export interface KolView {
  channelId: string;
  channelName: string;
  coreView: string;
  attitude: KolAttitude;
  evidence: KolEvidence[];
  sourceMessageCount: number;
  inputChars: number;
  inputTokens: number;
}

export interface KolChannelResult extends KolView {
  found: boolean;
}

export interface KolChannelRef {
  channelId: string;
  channelName: string;
  messageCount: number;
}

export interface KolChannelList {
  date: string;
  windowStart: string;
  subscribedCount: number;
  channels: KolChannelRef[];
  asOf: string;
}

export interface KolCompareResult {
  date: string;
  found: boolean;
  summary: string;
  consensus: string[];
  divergence: string[];
  kolViews: KolView[];
  channelCount: number;
  completedChannelCount: number;
  comparisonReady: boolean;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 2 * 60 * 60;
const CHANNEL_CACHE_TTL_SECONDS = 60 * 60;
const MESSAGE_PAGE_SIZE = 100;
const DEFAULT_MAX_CHANNEL_CHARS = 600_000;
const HARD_MAX_CHANNEL_CHARS = 900_000;

interface KolMessageRow {
  id: string;
  feishuMsgId: string;
  createdAt: Date;
  content: string;
  channel: { name: string };
  imagesList: Array<{ ocrText: string | null }>;
}

function positiveEnvInt(name: string, fallback: number, max: number): number {
  const value = Number.parseInt(process.env[name] ?? "", 10);
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(Math.max(value, 10_000), max);
}

function channelMaterialLimit(): number {
  return positiveEnvInt(
    "KOL_COMPARE_MAX_CHANNEL_CHARS",
    DEFAULT_MAX_CHANNEL_CHARS,
    HARD_MAX_CHANNEL_CHARS,
  );
}

function beijingDate(date: Date): string {
  return new Date(date.getTime() + 8 * 60 * 60_000).toISOString().slice(0, 10);
}

export function getLastTradingDayCloseUtc(now: Date = new Date()): Date {
  const beijing = new Date(now.getTime() + 8 * 60 * 60_000);
  const target = new Date(Date.UTC(
    beijing.getUTCFullYear(),
    beijing.getUTCMonth(),
    beijing.getUTCDate(),
  ));
  const day = target.getUTCDay();

  if (day === 6) {
    target.setUTCDate(target.getUTCDate() - 1);
  } else if (day === 0) {
    target.setUTCDate(target.getUTCDate() - 2);
  } else if (beijing.getUTCHours() < 18) {
    target.setUTCDate(target.getUTCDate() - 1);
    if (target.getUTCDay() === 0) target.setUTCDate(target.getUTCDate() - 2);
  }

  return new Date(Date.UTC(
    target.getUTCFullYear(),
    target.getUTCMonth(),
    target.getUTCDate(),
    10,
  ));
}

function windowLabel(start: Date, end: Date): string {
  const format = (date: Date) =>
    date.toLocaleString("zh-CN", {
      timeZone: "Asia/Shanghai",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return format(start) + " 至 " + format(end);
}

export async function listKolCompareChannels(userId: string): Promise<KolChannelList> {
  const now = new Date();
  const since = getLastTradingDayCloseUtc(now);
  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channelId: true, channel: { select: { name: true } } },
  });
  const nameById = new Map(subscriptions.map((item) => [item.channelId, item.channel.name]));
  const channelIds = [...nameById.keys()];
  if (channelIds.length === 0) {
    return {
      date: beijingDate(now),
      windowStart: since.toISOString(),
      subscribedCount: 0,
      channels: [],
      asOf: now.toISOString(),
    };
  }

  const grouped = await prisma.message.groupBy({
    by: ["channelId"],
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: since },
      channel: { isActive: true },
    },
    _count: { _all: true },
  });
  const channels = grouped
    .map((group) => ({
      channelId: group.channelId,
      channelName: nameById.get(group.channelId) ?? "频道",
      messageCount: group._count._all,
    }))
    .sort((a, b) => b.messageCount - a.messageCount);

  return {
    date: beijingDate(now),
    windowStart: since.toISOString(),
    subscribedCount: channelIds.length,
    channels,
    asOf: now.toISOString(),
  };
}

async function gatherChannelMaterial(
  channelId: string,
  since: Date,
  limit: number,
): Promise<{ channelName: string; selection: KolMaterialSelection }> {
  let cursor: { id: string; createdAt: Date } | null = null;
  let selection: KolMaterialSelection = {
    material: "",
    sources: [],
    chars: 0,
    reachedBudget: false,
  };
  let channelName = "频道";

  while (!selection.reachedBudget) {
    const page: KolMessageRow[] = await prisma.message.findMany({
      where: {
        channelId,
        createdAt: { gte: since },
        channel: { isActive: true },
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: MESSAGE_PAGE_SIZE,
      select: {
        id: true,
        feishuMsgId: true,
        createdAt: true,
        content: true,
        channel: { select: { name: true } },
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    });
    if (page.length === 0) break;

    for (const row of page) {
      channelName = row.channel.name;
      const content = appendUniqueOcrText(
        row.content,
        row.imagesList.map((image) => image.ocrText).filter((text): text is string => Boolean(text)),
      ).trim();
      selection = appendKolSourceMessage(
        selection,
        {
          messageId: row.feishuMsgId,
          createdAt: row.createdAt.toISOString(),
          content,
        },
        limit,
      );
      if (selection.reachedBudget) break;
    }

    const last = page[page.length - 1];
    cursor = { id: last.id, createdAt: last.createdAt };
    if (page.length < MESSAGE_PAGE_SIZE) break;
  }

  return { channelName, selection };
}

function emptyChannel(channelId: string, channelName = "频道"): KolChannelResult {
  return {
    channelId,
    channelName,
    found: false,
    coreView: "",
    attitude: "中性",
    evidence: [],
    sourceMessageCount: 0,
    inputChars: 0,
    inputTokens: 0,
  };
}

class KolChannelGenerationError extends Error {}

export async function getKolChannelView(channelId: string): Promise<KolChannelResult> {
  const now = new Date();
  const since = getLastTradingDayCloseUtc(now);
  const initialBudget = channelMaterialLimit();
  const key = "ai:kol-compare:channel:v1:" + since.toISOString() + ":" + initialBudget + ":" + channelId;

  try {
    return await cachedJson(key, CHANNEL_CACHE_TTL_SECONDS, async () => {
      let budget = initialBudget;
      while (true) {
        const { channelName, selection } = await gatherChannelMaterial(channelId, since, budget);
        if (selection.sources.length === 0 || !selection.material) {
          return emptyChannel(channelId, channelName);
        }

        const llm = await callLLM({
          messages: buildKolChannelMessages(
            windowLabel(since, now),
            channelName,
            selection.material,
          ),
          purpose: "kol_compare_channel",
          maxTokens: 1800,
          temperature: 0.25,
          timeoutMs: 60_000,
        });
        if (!llm.ok) {
          const contextLimit = /context.{0,60}(length|limit|window|size)|maximum.{0,30}(tokens|context)|too many (input )?tokens|input.{0,30}too long|prompt.{0,30}too long/i
            .test(llm.error);
          if (contextLimit && budget > 50_000) {
            budget = Math.max(50_000, Math.floor(budget * 0.6));
            continue;
          }
          throw new KolChannelGenerationError(llm.error);
        }

        const analysis = parseKolChannelOutput(llm.content, selection.sources);
        if (!analysis) throw new KolChannelGenerationError("invalid_channel_analysis");

        return {
          channelId,
          channelName,
          found: true,
          ...analysis,
          sourceMessageCount: selection.sources.length,
          inputChars: selection.chars,
          inputTokens: llm.inputTokens,
        };
      }
    });
  } catch (error) {
    if (error instanceof KolChannelGenerationError) throw error;
    throw error;
  }
}

function emptyResult(date: string, channelCount: number): KolCompareResult {
  return {
    date,
    found: false,
    summary: "当前时间范围内没有足够的频道内容可供比较。",
    consensus: [],
    divergence: [],
    kolViews: [],
    channelCount,
    completedChannelCount: 0,
    comparisonReady: false,
    asOf: new Date().toISOString(),
    disclaimer: KOL_COMPARE_DISCLAIMER,
  };
}

export async function getKolCompare(
  userId: string,
  requestedChannelIds: string[],
): Promise<KolCompareResult> {
  const now = new Date();
  const date = beijingDate(now);
  const requested = [...new Set(requestedChannelIds.filter(Boolean))].slice(0, 1000);
  if (requested.length === 0) return emptyResult(date, 0);

  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      channelId: { in: requested },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channelId: true },
  });
  const channelIds = [...new Set(subscriptions.map((item) => item.channelId))];
  if (channelIds.length === 0) return emptyResult(date, 0);

  const hourBucket = now.toISOString().slice(0, 13);
  const digest = createHash("sha256").update(channelIds.slice().sort().join("\n")).digest("hex").slice(0, 24);
  const cacheKey = "ai:kol-compare:v3:" + userId + ":" + date + ":" + hourBucket + ":" + digest;

  return cachedJson(cacheKey, CACHE_TTL_SECONDS, async () => {
    const channelResults = await Promise.all(channelIds.map((channelId) => getKolChannelView(channelId)));
    const kolViews: KolView[] = channelResults
      .filter((result) => result.found)
      .map((result) => ({
        channelId: result.channelId,
        channelName: result.channelName,
        coreView: result.coreView,
        attitude: result.attitude,
        evidence: result.evidence,
        sourceMessageCount: result.sourceMessageCount,
        inputChars: result.inputChars,
        inputTokens: result.inputTokens,
      }));
    if (kolViews.length === 0) return emptyResult(date, channelIds.length);

    const comparison = await callLLM({
      messages: buildKolComparisonMessages(date, kolViews),
      purpose: "kol_compare",
      maxTokens: 1800,
      temperature: 0.25,
      timeoutMs: 60_000,
    });
    const analysis = comparison.ok ? parseKolComparisonOutput(comparison.content) : null;

    return {
      date,
      found: true,
      summary: analysis?.summary ?? "已整理各频道核心观点；跨频道共识与分歧暂未能稳定生成。",
      consensus: analysis?.consensus ?? [],
      divergence: analysis?.divergence ?? [],
      kolViews,
      channelCount: channelIds.length,
      completedChannelCount: kolViews.length,
      comparisonReady: Boolean(analysis),
      asOf: new Date().toISOString(),
      disclaimer: KOL_COMPARE_DISCLAIMER,
    };
  });
}

export async function isSubscribedKolChannel(userId: string, channelId: string): Promise<boolean> {
  const now = new Date();
  const subscription = await prisma.subscription.findFirst({
    where: {
      userId,
      channelId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      channel: { isActive: true, isListed: true },
    },
    select: { id: true },
  });
  return Boolean(subscription);
}
