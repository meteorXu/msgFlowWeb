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
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { hydrateLinks } from "@/lib/brief-link-hydration";
import type {
  BriefData,
  BriefLink,
  BriefMessage,
  BriefSourceInfo,
  BriefTemperature,
  BriefTopPath,
  BriefWindow,
  BriefWordCloud,
} from "@/lib/brief-types";

/**
 * 早盘简报排除频道(按 channel.name 精确匹配)。
 * 见文件头注释——这些是结构上不适合早盘"今日看点"视角的信源。
 * 想再加:在数组里 append,部署后下次 cron 生效。
 */
export const EXCLUDED_BRIEF_CHANNELS = ["黑火信息差", "嗅嗅挖金", "坦途宏观"] as const;

/**
 * 消息级噪音过滤:剔除与盘前主题无关、无信息量的消息，避免被写进《盘前早知道》。
 * 例如 B 站等自动转发("我发布了新作品，快来看看！")、纯占位("[图片]；【群友】")。
 * 注意:带链接素材(docx / 有道云已抓取正文)的消息一律保留——保护大V合集 docx 直出路径。
 * 想再加规则:往 NOISE_PHRASES 里 append，部署后下次 cron 生效。
 */
const NOISE_PHRASES = [
  "我发布了新作品",
  "我发布了新视频",
  "我发布了新专栏",
  "我上传了",
  "投稿了",
  "快来看看",
];
// 纯占位 token 与任意【…】标签(频道名/群友/系统消息等)，不计入有效内容；
// 真实内容通常在括号之外，剥离后若仍有文字则保留，故不会误删带正文的消息。
const NOISE_PLACEHOLDER_RE = /\[图片\]|\[视频\]|【[^】]*】/g;
// 标点/分隔/空白，用于判断剥离后是否还剩实质文字。
const NOISE_SEPARATOR_RE = /[；;，,、。.!！?？·•|\-—~\s]+/g;
// 入群/退群系统通知(名字可变),如"欢迎 X Parents 加入本群"、"X 退出了群聊"——非有效信息。
const NOISE_MEMBERSHIP_RE = /欢迎[\s\S]{0,40}?加入(本群|群聊|本群聊|群)|[^；;。\n]{1,30}?(?:退出了?|被移出)(本群|群聊|群)/g;

function isNoiseMessage(m: BriefMessage): boolean {
  // 有 docx 链接，或有已成功抓取正文的链接 → 一定保留（携带素材，且保护大V合集 docx）。
  const hasMaterialLink = m.links.some(
    (l) => l.urlType === "docx" || (l.fetchStatus === "success" && Boolean(l.extractedText?.trim())),
  );
  if (hasMaterialLink) return false;

  const text = appendUniqueOcrText(m.content, m.ocrTexts);
  // 先剥占位 token，再剥已知自动转发短语，最后剥分隔符——若无实质文字残留则判为噪音。
  let remainder = text.replace(NOISE_PLACEHOLDER_RE, "");
  remainder = remainder.replace(NOISE_MEMBERSHIP_RE, "");
  for (const phrase of NOISE_PHRASES) remainder = remainder.split(phrase).join("");
  remainder = remainder.replace(NOISE_SEPARATOR_RE, "").trim();
  // 仅当剥离已知噪音后毫无实质文字残留时才判为噪音，避免误删短的真实信号。
  return remainder.length === 0;
}

// -------- 时间窗 --------

const BRIEF_START_HOUR = 18;
const BRIEF_END_HOUR = 9;
const BRIEF_END_MINUTE = 0;

function beijingNow(): Date {
  // server 用真实时间戳,业务用固定 UTC+8 wall clock 解释,不依赖运行时本地时区。
  return new Date();
}

function toBeijingWallClock(date: Date): Date {
  return new Date(date.getTime() + 8 * 3_600_000);
}

function formatBeijingWallClock(dt: Date): string {
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")} ${String(dt.getUTCHours()).padStart(2, "0")}:${String(dt.getUTCMinutes()).padStart(2, "0")}`;
}

function previousWeekdayOffset(day: number): number {
  // UTC day: 0 Sunday, 1 Monday ... 6 Saturday.
  if (day === 1) return 3;
  if (day === 0) return 2;
  return 1;
}

export function computeBriefWindow(
  now: Date = beijingNow(),
  opts: { endAt?: Date } = {},
): BriefWindow {
  // 用 UTC+8 解释"前一交易日 18:00 / 今天 09:00"。
  // 手动生成时,endAt = 点击时刻,数据窗变为 [前一交易日 18:00, 点击时刻)。
  // 这里按工作日处理交易日; 法定节假日休市可后续接入交易日历表。
  const bj = toBeijingWallClock(now);

  const y = bj.getUTCFullYear();
  const m = bj.getUTCMonth();
  const d = bj.getUTCDate();

  // 前一交易日 18:00 (Asia/Shanghai)
  const start = new Date(Date.UTC(y, m, d - previousWeekdayOffset(bj.getUTCDay()), BRIEF_START_HOUR, 0, 0));
  // 今天 09:00 (Asia/Shanghai),或手动点击时刻
  const scheduledEnd = new Date(Date.UTC(y, m, d, BRIEF_END_HOUR, BRIEF_END_MINUTE, 0));
  const currentEnd = toBeijingWallClock(opts.endAt ?? now);
  const end = currentEnd.getTime() < scheduledEnd.getTime() ? currentEnd : scheduledEnd;

  // 重新转回 UTC ISO(用真实时间戳)
  const startIso = new Date(start.getTime() - 8 * 3_600_000).toISOString();
  const endIso = new Date(end.getTime() - 8 * 3_600_000).toISOString();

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
    wordCloud: [],
    temperature: { raw: null, summary: null },
    topPaths: [],
  };
}
