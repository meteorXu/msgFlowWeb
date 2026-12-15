import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { allStockNames } from "@/lib/stock-names";

export const WORD_CLOUD_LIMIT = 50;
export const WORD_CLOUD_CACHE_TTL_MS = 60 * 1000;
export const WORD_CLOUD_WINDOW_MS = 24 * 60 * 60 * 1000;

export type WordCloudScope = "market" | "research";
export const WORD_CLOUD_SCOPES: WordCloudScope[] = ["market", "research"];

export type WordCloudItem = {
  word: string;
  count: number;
};

export type WordCloudPayload = {
  words: WordCloudItem[];
  updatedAt: string | null;
  cached: boolean;
  stale?: boolean;
};

export const WORD_CLOUD_CACHE = {
  market: {
    wordsKey: "word_cloud",
    updatedAtKey: "word_cloud_updated_at",
    watermarkKey: "word_cloud_watermark",
    description: "Top 50 market high-frequency words",
  },
  research: {
    wordsKey: "word_cloud_research",
    updatedAtKey: "word_cloud_research_updated_at",
    watermarkKey: "word_cloud_research_watermark",
    description: "Top 50 research high-frequency words",
  },
} as const satisfies Record<WordCloudScope, {
  wordsKey: string;
  updatedAtKey: string;
  watermarkKey: string;
  description: string;
}>;

/**
 * Whether the cloud has to be recomputed.
 *
 * The corpus is a rolling window, so a watermark that did not move means the
 * same messages are in it and the result cannot have changed. The hourly cron
 * then skips the scan of the whole window instead of recomputing it.
 */
export function shouldRecomputeWordCloud(
  storedWatermark: string | null,
  currentWatermark: string | null,
  hasCache: boolean,
): boolean {
  if (!hasCache) return true;
  if (!currentWatermark) return false;
  return storedWatermark !== currentWatermark;
}

/**
 * 词云白名单 —— 只统计三类词:
 *   1. 个股:stock_names.json 里的 2000 个股票名
 *   2. 行业/板块:可指认的具体板块名
 *   3. 涨跌情绪:有明确多空方向的词(涨停/炸板/跳水/分歧 ...)
 *   以及有明确利空利好的事件(并购/重组/暴雷/ST ...)
 *
 * 不统计:分类维度(题材/概念)、技术指标载体(均线)、风格描述(趋势/波段)、
 * 报表流程(年报/财报)、融资工具(定增/可转债)这类中性词 ——
 * 它们几乎出现在每一句行情文本里,会把"高频信号"面板变成噪声。
 */
const FINANCIAL_WHITELIST = new Set([
  "买入", "卖出", "建仓", "加仓", "减仓", "清仓", "满仓", "空仓", "补仓",
  "追涨", "杀跌", "高抛", "低吸", "止损", "止盈", "套牢", "解套", "割肉",
  "打板", "排板", "撤单",
  "涨停", "跌停", "炸板", "核按钮", "翘板", "天地板", "地天板",
  "缩量", "冲高", "回落", "跳水", "拉升", "砸盘", "洗盘", "吸筹", "出货",
  // 涨跌情绪补充
  "领涨", "领跌", "爆发", "恐慌", "贪婪", "普涨", "普跌", "分化加剧",
  "反包", "一字", "换手率", "封板", "开板", "连板高度", "情绪回暖", "情绪退潮",
  "集合竞价", "一字板", "连板", "断板", "反包",
  "科技", "半导体", "芯片", "集成电路", "AI", "人工智能", "算力", "大模型",
  "新能源", "光伏", "锂电", "储能", "风电", "核电",
  "医药", "中药", "医疗器械",
  "白酒", "消费", "汽车", "新能源车",
  "房地产", "银行", "保险", "券商",
  "军工", "国防", "农业",
  "电力", "特高压", "虚拟电厂",
  "钢铁", "煤炭", "有色", "稀土", "铜", "铝",
  "化工", "石油", "油气",
  "游戏", "影视", "教育", "旅游",
  "环保", "碳中和", "数字经济", "信创", "网络安全",
  // 行业/题材补充：覆盖当前活跃方向与结构性主线
  "机器人", "人形机器人", "减速器", "固态电池", "钠离子", "氢能", "钙钛矿",
  "光模块", "存储", "交换机", "服务器", "PCB", "MLCC", "面板",
  "创新药", "减肥药", "CRO", "宠物", "预制菜", "谷子", "短剧", "数据要素",
  "央企", "国企", "中字头", "次新", "苹果链", "华为链", "英伟达", "特斯拉",
  "铜缆", "超导", "算力租赁", "国资改革", "并购重组", "高标", "首板", "连板股",
  "黑天鹅", "暴雷", "违约", "ST", "戴帽", "摘帽",
  "并购", "重组", "解禁", "业绩", "制裁",
  "龙头", "主线", "分歧", "一致", "背离", "跷跷板",
  "金叉", "死叉",
  "美联储", "央行", "关税", "贸易战", "通胀", "降息", "加息",
  ...allStockNames(),
]);

const BLOCKLIST = new Set([
  "竞价", "仓位", "持仓",
  "放量", "筹码", "支撑", "退市", "压力", "轮动",
  "市场", "公司", "股份", "需求", "软件", "应用",
  "一个", "就是", "都是", "群友", "各位",
  "今天", "昨天", "明天", "周五", "周一", "目前", "已经", "这个", "那个",
  "老师", "廖峥", "杰哥", "大成", "洪灏",
  "0%", "1%", "-0%",
]);

const EXCLUDED_CHANNEL_NAMES = ["嗅嗅挖金"];
const WHITELIST_REGEX = new RegExp(
  Array.from(FINANCIAL_WHITELIST)
    .filter((word) => word.length >= 2)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|"),
  "g",
);

export function extractWordCloudCandidates(text: string): string[] {
  if (!text) return [];

  const cleaned = text
    .replace(/[：:][^。！？\n]*/g, "")
    .replace(/^[老某各][师人说好各位朋友们]/g, "");

  const results: string[] = [];
  const segments = cleaned.split(/[，。！？；：、""''《》【】（()）\n\r\s,.!?;:"'()[\]\s]+/);

  for (const segment of segments) {
    if (!segment || segment.length < 2) continue;
    const chars = segment.split("").filter((char) => char.trim());
    for (let i = 0; i < chars.length; i++) {
      for (let len = 2; len <= 4 && i + len <= chars.length; len++) {
        results.push(chars.slice(i, i + len).join(""));
      }
    }
  }

  return results;
}

export function isValidWordCloudWord(word: string): boolean {
  return !BLOCKLIST.has(word) && FINANCIAL_WHITELIST.has(word);
}

export function countWordCloudTerms(texts: string[], limit = WORD_CLOUD_LIMIT): WordCloudItem[] {
  const wordCounts = new Map<string, number>();

  for (const text of texts) {
    if (!text) continue;

    for (const word of extractWordCloudCandidates(text)) {
      if (isValidWordCloudWord(word)) {
        wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
      }
    }

    for (const match of text.matchAll(WHITELIST_REGEX)) {
      const word = match[0];
      if (word.length >= 2 && !BLOCKLIST.has(word)) {
        wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
      }
    }
  }

  return Array.from(wordCounts.entries())
    .filter(([word]) => isValidWordCloudWord(word))
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([word, count]) => ({ word, count }));
}

export function wordCloudWindowStart(now: Date = new Date()): Date {
  return new Date(now.getTime() - WORD_CLOUD_WINDOW_MS);
}

export async function calculateWordCloud(scope: WordCloudScope): Promise<WordCloudItem[]> {
  const since = wordCloudWindowStart();

  const messages = scope === "research"
    ? await prisma.$queryRaw<{ content: string | null; ocrText: string | null }[]>`
      SELECT
        m."content" AS "content",
        (
          SELECT string_agg(mi."ocrText", E'\n')
          FROM "MessageImage" mi
          WHERE mi."messageId" = m."id"
            AND mi."ocrStatus" = 'success'
            AND mi."ocrText" IS NOT NULL
        ) AS "ocrText"
      FROM "Message" m
      JOIN "Channel" c ON c.id = m."channelId"
      WHERE m."createdAt" >= ${since}
        AND c."isActive" = true
        AND c."category" = 'research'
        AND c."name" NOT IN (${Prisma.join(EXCLUDED_CHANNEL_NAMES)})
    `
    : await prisma.$queryRaw<{ content: string | null; ocrText: string | null }[]>`
      SELECT
        m."content" AS "content",
        (
          SELECT string_agg(mi."ocrText", E'\n')
          FROM "MessageImage" mi
          WHERE mi."messageId" = m."id"
            AND mi."ocrStatus" = 'success'
            AND mi."ocrText" IS NOT NULL
        ) AS "ocrText"
      FROM "Message" m
      JOIN "Channel" c ON c.id = m."channelId"
      WHERE m."createdAt" >= ${since}
        AND c."isActive" = true
        AND c."isListed" = true
        AND c."category" IS DISTINCT FROM 'research'
        AND c."category" IS DISTINCT FROM 'news'
        AND c."name" NOT IN (${Prisma.join(EXCLUDED_CHANNEL_NAMES)})
    `;

  return countWordCloudTerms(
    messages.map((message) => [message.content, message.ocrText].filter(Boolean).join("\n")),
  );
}

export async function readWordCloudCache(): Promise<Record<WordCloudScope, WordCloudPayload>> {
  const settings = await prisma.systemSettings.findMany({
    where: {
      key: {
        in: WORD_CLOUD_SCOPES.flatMap((scope) => [
          WORD_CLOUD_CACHE[scope].wordsKey,
          WORD_CLOUD_CACHE[scope].updatedAtKey,
        ]),
      },
    },
  });

  return Object.fromEntries(
    WORD_CLOUD_SCOPES.map((scope) => {
      const cache = WORD_CLOUD_CACHE[scope];
      const cloudEntry = settings.find((setting) => setting.key === cache.wordsKey);
      const updatedAtEntry = settings.find((setting) => setting.key === cache.updatedAtKey);
      const cacheAge = updatedAtEntry
        ? Date.now() - new Date(updatedAtEntry.value).getTime()
        : Infinity;
      let words: WordCloudItem[] = [];
      try {
        words = cloudEntry ? JSON.parse(cloudEntry.value) : [];
      } catch {
        words = [];
      }
      return [scope, {
        words,
        updatedAt: updatedAtEntry?.value ?? null,
        cached: Boolean(cloudEntry),
        stale: cacheAge >= WORD_CLOUD_CACHE_TTL_MS,
      } satisfies WordCloudPayload];
    }),
  ) as Record<WordCloudScope, WordCloudPayload>;
}

export async function persistWordCloud(scope: WordCloudScope, words: WordCloudItem[], updatedAtIso = new Date().toISOString()) {
  const cache = WORD_CLOUD_CACHE[scope];
  await prisma.$transaction([
    prisma.systemSettings.upsert({
      where: { key: cache.wordsKey },
      update: { value: JSON.stringify(words) },
      create: { key: cache.wordsKey, value: JSON.stringify(words), description: cache.description },
    }),
    prisma.systemSettings.upsert({
      where: { key: cache.updatedAtKey },
      update: { value: updatedAtIso },
      create: { key: cache.updatedAtKey, value: updatedAtIso, description: "Word cloud cache time" },
    }),
  ]);
}

export async function touchWordCloudScopes(scopes: WordCloudScope[], updatedAtIso = new Date().toISOString()) {
  await prisma.$transaction(
    scopes.map((scope) => {
      const cache = WORD_CLOUD_CACHE[scope];
      return prisma.systemSettings.upsert({
        where: { key: cache.updatedAtKey },
        update: { value: updatedAtIso },
        create: { key: cache.updatedAtKey, value: updatedAtIso, description: "Word cloud cache time" },
      });
    }),
  );
}

export async function recomputeAndPersistWordCloud(scope: WordCloudScope): Promise<WordCloudItem[]> {
  const words = await calculateWordCloud(scope);
  if (words.length > 0) {
    await persistWordCloud(scope, words);
  }
  return words;
}


/**
 * The fingerprint of the corpus behind a scope.
 *
 * The row count and the newest message together change whenever the window
 * gains or loses a message, which is exactly when the cloud can differ.
 */
export async function wordCloudWatermark(scope: WordCloudScope): Promise<string | null> {
  const since = wordCloudWindowStart();
  const rows = scope === "research"
    ? await prisma.$queryRaw<{ count: bigint; newest: Date | null }[]>`
      SELECT count(*)::bigint AS count, MAX(m."createdAt") AS newest
      FROM "Message" m
      JOIN "Channel" c ON c.id = m."channelId"
      WHERE m."createdAt" >= ${since}
        AND c."isActive" = true
        AND c."category" = 'research'
        AND c."name" NOT IN (${Prisma.join(EXCLUDED_CHANNEL_NAMES)})
    `
    : await prisma.$queryRaw<{ count: bigint; newest: Date | null }[]>`
      SELECT count(*)::bigint AS count, MAX(m."createdAt") AS newest
      FROM "Message" m
      JOIN "Channel" c ON c.id = m."channelId"
      WHERE m."createdAt" >= ${since}
        AND c."isActive" = true
        AND c."isListed" = true
        AND c."category" IS DISTINCT FROM 'research'
        AND c."category" IS DISTINCT FROM 'news'
        AND c."name" NOT IN (${Prisma.join(EXCLUDED_CHANNEL_NAMES)})
    `;
  const row = rows[0];
  if (!row || Number(row.count ?? 0) === 0) return null;
  return `${Number(row.count)}:${row.newest ? new Date(row.newest).toISOString() : ""}`;
}

export async function readWordCloudWatermark(scope: WordCloudScope): Promise<string | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key: WORD_CLOUD_CACHE[scope].watermarkKey },
    select: { value: true },
  });
  return row?.value ?? null;
}

async function persistWordCloudWatermark(scope: WordCloudScope, watermark: string | null): Promise<void> {
  if (!watermark) return;
  await prisma.systemSettings.upsert({
    where: { key: WORD_CLOUD_CACHE[scope].watermarkKey },
    update: { value: watermark, description: "Word cloud corpus watermark" },
    create: { key: WORD_CLOUD_CACHE[scope].watermarkKey, value: watermark, description: "Word cloud corpus watermark" },
  });
}

export async function recomputeAndPersistWordClouds(scopes: WordCloudScope[] = WORD_CLOUD_SCOPES) {
  const nowIso = new Date().toISOString();
  const cached = await readWordCloudCache();
  const results = await Promise.all(scopes.map(async (scope) => {
    const watermark = await wordCloudWatermark(scope);
    const storedWatermark = await readWordCloudWatermark(scope);
    const hasCache = (cached[scope]?.words?.length ?? 0) > 0;
    if (!shouldRecomputeWordCloud(storedWatermark, watermark, hasCache)) {
      return [scope, cached[scope]?.words ?? []] as const;
    }
    const words = await calculateWordCloud(scope);
    if (words.length > 0) {
      await persistWordCloud(scope, words, nowIso);
      await persistWordCloudWatermark(scope, watermark);
    }
    return [scope, words] as const;
  }));
  const clouds = Object.fromEntries(results) as Record<WordCloudScope, WordCloudItem[]>;
  const emptyScopes = results.filter(([, words]) => words.length === 0).map(([scope]) => scope);
  if (emptyScopes.length > 0) {
    await touchWordCloudScopes(emptyScopes, nowIso);
  }
  return { clouds, updatedAt: nowIso };
}
