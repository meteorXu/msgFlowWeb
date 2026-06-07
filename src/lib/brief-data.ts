/**
 * brief-data.ts - 盘前早知道的数据聚合。
 *
 * 输入时间窗(Asia/Shanghai):
 *   [昨天 18:00, 今天 09:00)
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

/**
 * 早盘简报排除频道(按 channel.name 精确匹配)。
 * 见文件头注释——这些是结构上不适合早盘"今日看点"视角的信源。
 * 想再加:在数组里 append,部署后下次 cron 生效。
 */
export const EXCLUDED_BRIEF_CHANNELS = ["黑火信息差", "嗅嗅挖金", "坦途宏观"] as const;

export interface BriefWindow {
  startIso: string; // 昨天 18:00
  endIso: string;   // 今天 09:00,手动生成时为点击时刻
  startLabel: string; // "2026-06-03 18:00"
  endLabel: string;   // "2026-06-04 09:00"
}

export interface BriefLink {
  url: string;
  urlType: string;
  extractedText: string | null;
  fetchStatus: string;
}

export interface BriefMessage {
  id: string;
  channelId: string;
  channelName: string;
  content: string;
  createdAt: string;
  links: BriefLink[];
}

export interface BriefWordCloud {
  word: string;
  count: number;
}

export interface BriefTemperature {
  raw: Record<string, unknown> | null;
  /** 简化的强弱比,例如 "2345↑ / 1234↓";缺数据时为 null */
  summary: string | null;
}

export interface BriefTopPath {
  path: string;
  events: number;
  totalDurationMs: number;
}

export interface BriefSourceInfo {
  /** 实际命中的非排除频道数(用来回显 + 健康检查) */
  channelCount: number;
  /** 命中的频道名列表 */
  channelNames: string[];
  /** 命中的消息总数(在 take 上限内) */
  messageCount: number;
  /** 命中的频道中实际被排除的(理论上应该等于 EXCLUDED_BRIEF_CHANNELS 的命中子集) */
  excludedChannelNames: string[];
}

export interface BriefData {
  window: BriefWindow;
  source: BriefSourceInfo;
  bigVMessages: BriefMessage[];
  messages: BriefMessage[];
  wordCloud: BriefWordCloud[];
  temperature: BriefTemperature;
  topPaths: BriefTopPath[];
}

// -------- 时间窗 --------

const BRIEF_START_HOUR = 18;
const BRIEF_END_HOUR = 9;
const BRIEF_END_MINUTE = 0;

function beijingNow(): Date {
  // 与 app 其他地方一致:server 用 UTC 字段,业务用 Asia/Shanghai 解释
  return new Date();
}

function toBeijingWallClock(date: Date): Date {
  const utc = date.getTime() + date.getTimezoneOffset() * 60_000;
  return new Date(utc + 8 * 3_600_000);
}

function formatBeijingWallClock(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

export function computeBriefWindow(
  now: Date = beijingNow(),
  opts: { endAt?: Date } = {},
): BriefWindow {
  // 用 UTC+8 解释"昨天 18:00 / 今天 09:00"。
  // 手动生成时,endAt = 点击时刻,数据窗变为 [昨天 18:00, 点击时刻)。
  const bj = toBeijingWallClock(now);

  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate();

  // 昨天 18:00 (Asia/Shanghai)
  const start = new Date(Date.UTC(y, m, d - 1, BRIEF_START_HOUR, 0, 0));
  // 今天 09:00 (Asia/Shanghai),或手动点击时刻
  const scheduledEnd = new Date(Date.UTC(y, m, d, BRIEF_END_HOUR, BRIEF_END_MINUTE, 0));
  const end = opts.endAt ? toBeijingWallClock(opts.endAt) : scheduledEnd;

  // 重新转回 UTC ISO(用真实时间戳)
  const startIso = new Date(start.getTime() - 8 * 3_600_000).toISOString();
  const endIso = opts.endAt
    ? opts.endAt.toISOString()
    : new Date(end.getTime() - 8 * 3_600_000).toISOString();

  return {
    startIso,
    endIso,
    startLabel: formatBeijingWallClock(start),
    endLabel: formatBeijingWallClock(end),
  };
}

// -------- 单条消息 + 它的 links --------

async function fetchMessagesWithLinks(
  channelIds: string[],
  startIso: string,
  endIso: string,
  limit = 200,
): Promise<BriefMessage[]> {
  if (!channelIds.length) return [];
  const rows = await prisma.message.findMany({
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: new Date(startIso), lt: new Date(endIso) },
    },
    include: {
      channel: { select: { name: true } },
      links: {
        select: {
          url: true,
          urlType: true,
          extractedText: true,
          fetchStatus: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((m) => ({
    id: m.id,
    channelId: m.channelId,
    channelName: m.channel.name,
    content: m.content,
    createdAt: m.createdAt.toISOString(),
    links: m.links.map((l) => ({
      url: l.url,
      urlType: l.urlType,
      extractedText: l.extractedText,
      fetchStatus: l.fetchStatus,
    })),
  }));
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
    const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
    const bj = new Date(utc + 8 * 3_600_000);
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
 *   时间窗 [昨天 18:00, 今天 09:00)
 *   信源 = 所有激活频道 EXCEPT EXCLUDED_BRIEF_CHANNELS
 *   上限 200 条(按 createdAt desc)
 */
const BRIEF_MESSAGE_LIMIT = 200;
const BIGV_MESSAGE_LIMIT = 1000;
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
    where: { isActive: true, isListed: true },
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

  const messages = includeIds.length
    ? await fetchMessagesWithLinks(includeIds, window.startIso, window.endIso, BRIEF_MESSAGE_LIMIT)
    : [];
  const bigVStartIso = new Date(
    new Date(window.startIso).getTime() - BIGV_WINDOW_EXTRA_HOURS * 3_600_000,
  ).toISOString();
  const bigVMessages = bigVIds.length
    ? await fetchMessagesWithLinks(bigVIds, bigVStartIso, window.endIso, BIGV_MESSAGE_LIMIT)
    : [];

  return {
    window,
    source: {
      channelCount: includeChannels.length,
      channelNames: includeChannels.map((c) => c.name),
      messageCount: messages.length + bigVMessages.length,
      excludedChannelNames: excludedHits,
    },
    bigVMessages,
    messages,
    wordCloud: [],
    temperature: { raw: null, summary: null },
    topPaths: [],
  };
}
