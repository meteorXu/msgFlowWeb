/**
 * brief-data.ts - 盘前早知道的数据聚合。
 *
 * 输入时间窗(Asia/Shanghai):
 *   [前一交易日 18:00, 今天 09:00)
 * 信源:
 *   - 所有激活频道 EXCEPT 黑火信息差 / 嗅嗅挖金 / 坦途宏观
 *     (这 3 个频道的内容形态不适合作为早盘"今日看点"信源:
 *      黑火 + 嗅嗅挖金是付费信息差群, 坦途宏观是宏观对冲视角,
 *      跟"盘前个股/板块"主题不直接对齐。)
 *   - 每条消息自动带上 MessageLink(已抓取的 docx / 有道云 摘要)
 *   - 词云 top10(SystemSettings.word_cloud)
 *   - 大盘温度(SystemSettings.stock_temperature)
 *   - 上一交易日 PageEvent top5(高互动 path)
 *
 * 失败兜底:所有数据源独立 try/catch,任何一个缺失不影响其他。
 */

import { prisma } from "@/lib/db";
import { hydrateLinks } from "@/lib/brief-link-hydration";
import { isNoiseMessage } from "@/lib/brief-noise";
import { beijingNow, computeBriefWindow, toBeijingWallClock } from "@/lib/brief-window";
import { excludeNewsWhere } from "@/lib/channel-category";
import type {
  BriefData,
  BriefLink,
  BriefMessage,
  BriefSourceInfo,
  BriefTemperature,
  BriefTopPath,
  BriefWordCloud,
} from "@/lib/brief-types";

/**
 * 早盘简报排除频道(按 channel.name 精确匹配)。
 * 见文件头注释——这些是结构上不适合早盘"今日看点"视角的信源。
 * 想再加:在数组里 append,部署后下次 cron 生效。
 */
export const EXCLUDED_BRIEF_CHANNELS = ["黑火信息差", "嗅嗅挖金", "坦途宏观"] as const;

// -------- 单条消息 + 它的 links --------

async function fetchMessagesWithLinks(
  channelIds: string[],
  startIso: string,
  endIso: string,
  limit?: number,
): Promise<BriefMessage[]> {
  if (!channelIds.length) return [];
  const rows = await prisma.message.findMany({
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: new Date(startIso), lt: new Date(endIso) },
    },
    include: {
      channel: { select: { name: true } },
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
      links: {
        select: {
          id: true,
          url: true,
          urlType: true,
          extractedText: true,
          fetchStatus: true,
          errorMessage: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    ...(limit ? { take: limit } : {}),
  });
  return Promise.all(rows.map(async (m) => ({
    id: m.id,
    channelId: m.channelId,
    channelName: m.channel.name,
    content: m.content,
    createdAt: m.createdAt.toISOString(),
    ocrTexts: m.imagesList.map((image) => image.ocrText?.trim()).filter((text): text is string => Boolean(text)),
    links: await hydrateLinks(m.links.map((l) => ({
      id: l.id,
      url: l.url,
      urlType: l.urlType,
      extractedText: l.extractedText,
      fetchStatus: l.fetchStatus,
      errorMessage: l.errorMessage,
    }))),
  })));
}

// -------- 词云 / 温度 / PageEvent --------

async function fetchWordCloud(): Promise<BriefWordCloud[]> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key: "word_cloud" } });
    if (!row) return [];
    const arr = JSON.parse(row.value);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((w: { word?: string; count?: number }) => ({
        word: String(w.word ?? ""),
        count: Number(w.count ?? 0),
      }))
      .filter((w) => w.word)
      .slice(0, 10);
  } catch {
    return [];
  }
}

async function fetchTemperature(): Promise<BriefTemperature> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key: "stock_temperature" } });
    if (!row) return { raw: null, summary: null };
    const obj = JSON.parse(row.value);
    const up = Number(obj.gt0 ?? 0);
    const down = Number(obj.lt0 ?? 0);
    const summary = up || down ? `${up}↑ / ${down}↓(昨收)` : null;
    return { raw: obj, summary };
  } catch {
    return { raw: null, summary: null };
  }
}

async function fetchTopPaths(now: Date = beijingNow()): Promise<BriefTopPath[]> {
  try {
    // 上一交易日:取 today 00:00 之前,统计 page_view 按 path 聚合
    const bj = toBeijingWallClock(now);
    const todayMidnightBj = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()));
    const todayMidnightUtc = new Date(todayMidnightBj.getTime() - 8 * 3_600_000);
    // 取前一天窗口
    const startUtc = new Date(todayMidnightUtc.getTime() - 24 * 3_600_000);
    const grouped = await prisma.pageEvent.groupBy({
      by: ["path"],
      where: {
        eventType: "page_view",
        createdAt: { gte: startUtc, lt: todayMidnightUtc },
      },
      _count: { _all: true },
      _sum: { durationMs: true },
      orderBy: { _count: { path: "desc" } },
      take: 5,
    });
    return grouped.map((g) => ({
      path: g.path,
      events: g._count._all,
      totalDurationMs: g._sum.durationMs ?? 0,
    }));
  } catch {
    return [];
  }
}

/**
 * 盘前早知道主聚合:
 *   时间窗 [前一交易日 18:00, 今天 09:00)
 *   信源 = 所有激活频道 EXCEPT EXCLUDED_BRIEF_CHANNELS
 *   不做全局消息条数截断,避免尾部频道在 prompt 前就被丢弃。
 */
const BIGV_WINDOW_EXTRA_HOURS = 18;

function isBigVChannelName(name: string): boolean {
  return /大V合集|大v合集|大Ｖ合集/i.test(name);
}

export async function gatherBriefData(
  now: Date = beijingNow(),
  opts: { endAt?: Date } = {},
): Promise<BriefData> {
  const window = computeBriefWindow(now, opts);

  // 解析全量激活频道,得到"应排除的 id 集合"和"保留的 id 集合"
  const allActive = await prisma.channel.findMany({
    where: { isActive: true, isListed: true, ...excludeNewsWhere },
    select: { id: true, name: true },
  });
  const excludedNames = new Set<string>(EXCLUDED_BRIEF_CHANNELS);
  const excludedHits = allActive
    .filter((c) => excludedNames.has(c.name))
    .map((c) => c.name);
  const includeChannels = allActive.filter((c) => !excludedNames.has(c.name));
  const bigVChannels = includeChannels.filter((c) => isBigVChannelName(c.name));
  const regularChannels = includeChannels.filter((c) => !isBigVChannelName(c.name));
  const includeIds = regularChannels.map((c) => c.id);
  const bigVIds = bigVChannels.map((c) => c.id);

  const messages = (includeIds.length
    ? await fetchMessagesWithLinks(includeIds, window.startIso, window.endIso)
    : []
  ).filter((m) => !isNoiseMessage(m));
  const bigVStartIso = new Date(
    new Date(window.startIso).getTime() - BIGV_WINDOW_EXTRA_HOURS * 3_600_000,
  ).toISOString();
  const bigVMessages = (bigVIds.length
    ? await fetchMessagesWithLinks(bigVIds, bigVStartIso, window.endIso)
    : []
  ).filter((m) => !isNoiseMessage(m));

  // source 只统计过滤后实际有材料的频道，避免 LLM 去覆盖一个只剩噪音的频道。
  const presentNames = Array.from(
    new Set([...messages, ...bigVMessages].map((m) => m.channelName)),
  );

  return {
    window,
    source: {
      channelCount: presentNames.length,
      channelNames: presentNames,
      messageCount: messages.length + bigVMessages.length,
      excludedChannelNames: excludedHits,
    },
    bigVMessages,
    messages,
    premarketChannelSummaries: [],
    wordCloud: [],
    temperature: { raw: null, summary: null },
    topPaths: [],
  };
}
