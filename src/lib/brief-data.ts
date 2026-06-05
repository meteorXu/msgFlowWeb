/**
 * brief-data.ts - 早盘一页纸的数据聚合。
 *
 * 输入时间窗(Asia/Shanghai):
 *   [昨天 18:00, 今天 08:30)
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
  endIso: string;   // 今天 08:30
  startLabel: string; // "2026-06-03 18:00"
  endLabel: string;   // "2026-06-04 08:30"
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
  messages: BriefMessage[];
  wordCloud: BriefWordCloud[];
  temperature: BriefTemperature;
  topPaths: BriefTopPath[];
}

// -------- 时间窗 --------

function beijingNow(): Date {
  // 与 app 其他地方一致:server 用 UTC 字段,业务用 Asia/Shanghai 解释
  return new Date();
}

export function computeBriefWindow(now: Date = beijingNow()): BriefWindow {
  // 用 UTC+8 解释"昨天 18:00 / 今天 08:30"
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const bj = new Date(utc + 8 * 3_600_000);

  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate();

  // 昨天 18:00 (Asia/Shanghai)
  const start = new Date(Date.UTC(y, m, d - 1, 18, 0, 0));
  // 今天 08:30 (Asia/Shanghai)
  const end = new Date(Date.UTC(y, m, d, 8, 30, 0));

  // 重新转回 UTC ISO(用真实时间戳)
  const startIso = new Date(start.getTime() - 8 * 3_600_000).toISOString();
  const endIso = new Date(end.getTime() - 8 * 3_600_000).toISOString();

  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;

  return {
    startIso,
    endIso,
    startLabel: fmt(start),
    endLabel: fmt(end),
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

// -------- 公开 API --------

/**
 * KOL 标记词规则——目前只供 Dashboard "今日必看 5 条" 使用,
 * 早盘一页纸已经用"全频道"信源,不再走标记词聚合。
 * 保留为 export 以便其他模块(消息卡片、未来的研报流)复用。
 */
export const KOL_MARKER_RULES: { channelName: string; marker: string; test: (s: string) => boolean }[] = [
  { channelName: "复盘哥", marker: "【明日思路】", test: (s) => s.includes("【明日思路】") },
  { channelName: "小猎豹", marker: "夜报", test: (s) => s.includes("夜报") },
  { channelName: "大成路", marker: "明天思路", test: (s) => /明天思路/.test(s) },
];

/**
 * 早盘一页纸主聚合:
 *   时间窗 [昨天 18:00, 今天 08:30)
 *   信源 = 所有激活频道 EXCEPT EXCLUDED_BRIEF_CHANNELS
 *   上限 200 条(按 createdAt desc)
 */
const BRIEF_MESSAGE_LIMIT = 200;

export async function gatherBriefData(now: Date = beijingNow()): Promise<BriefData> {
  const window = computeBriefWindow(now);

  // 解析全量激活频道,得到"应排除的 id 集合"和"保留的 id 集合"
  const allActive = await prisma.channel.findMany({
    where: { isActive: true },
    select: { id: true, name: true },
  });
  const excludedNames = new Set<string>(EXCLUDED_BRIEF_CHANNELS);
  const excludedHits = allActive
    .filter((c) => excludedNames.has(c.name))
    .map((c) => c.name);
  const includeChannels = allActive.filter((c) => !excludedNames.has(c.name));
  const includeIds = includeChannels.map((c) => c.id);

  const messages = includeIds.length
    ? await fetchMessagesWithLinks(includeIds, window.startIso, window.endIso, BRIEF_MESSAGE_LIMIT)
    : [];

  const [wordCloud, temperature, topPaths] = await Promise.all([
    fetchWordCloud(),
    fetchTemperature(),
    fetchTopPaths(now),
  ]);

  return {
    window,
    source: {
      channelCount: includeChannels.length,
      channelNames: includeChannels.map((c) => c.name),
      messageCount: messages.length,
      excludedChannelNames: excludedHits,
    },
    messages,
    wordCloud,
    temperature,
    topPaths,
  };
}

// -------- Dashboard "今日必看 5 条" 用的轻量聚合 --------

export interface DashboardHighlight {
  messageId: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  content: string;
  createdAt: string;
  marker: string;
}

/**
 * 复用 brief-data 的 KOL 标记词规则(复盘哥/小猎豹/大成路),
 * 拉今天 00:00 之后命中标记词的消息,按时间倒序取前 5 条。
 * 比 gatherBriefData 轻:不抓大V合集、词云、温度、PageEvent。
 */
export async function gatherDashboardHighlights(
  now: Date = beijingNow(),
  limit = 5,
): Promise<DashboardHighlight[]> {
  // 业务日 0:00 (Asia/Shanghai)
  const utc = now.getTime() + now.getTimezoneOffset() * 60_000;
  const bj = new Date(utc + 8 * 3_600_000);
  const midnightBj = new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()));
  const midnightUtc = new Date(midnightBj.getTime() - 8 * 3_600_000);

  const targetNames = KOL_MARKER_RULES.map((r) => r.channelName);
  const channels = await prisma.channel.findMany({
    where: { name: { in: targetNames }, isActive: true },
    select: { id: true, name: true, icon: true },
  });
  if (!channels.length) return [];
  const channelIds = channels.map((c) => c.id);
  const channelById = new Map(channels.map((c) => [c.id, c]));

  const rows = await prisma.message.findMany({
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: midnightUtc },
    },
    include: { channel: { select: { name: true, icon: true } } },
    orderBy: { createdAt: "desc" },
    take: 200, // 先取一批,客户端规则过滤后取 top
  });

  const highlights: DashboardHighlight[] = [];
  for (const m of rows) {
    const rule = KOL_MARKER_RULES.find((r) => r.channelName === m.channel.name);
    if (!rule) continue;
    if (!rule.test(m.content)) continue;
    const ch = channelById.get(m.channelId);
    highlights.push({
      messageId: m.id,
      channelId: m.channelId,
      channelName: m.channel.name,
      channelIcon: ch?.icon ?? m.channel.icon ?? null,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
      marker: rule.marker,
    });
    if (highlights.length >= limit) break;
  }
  return highlights;
}
