import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import stockNamesData from "../../../../../stock_names.json";
import { requireBearerSecret } from "@/lib/bearer-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const WORD_CLOUD_LIMIT = 50;
type WordCloudScope = "market" | "research";
const WORD_CLOUD_SCOPES: WordCloudScope[] = ["market", "research"];
const WORD_CLOUD_CACHE = {
  market: {
    wordsKey: "word_cloud",
    updatedAtKey: "word_cloud_updated_at",
    description: "Top 50 market high-frequency words",
  },
  research: {
    wordsKey: "word_cloud_research",
    updatedAtKey: "word_cloud_research_updated_at",
    description: "Top 50 research high-frequency words",
  },
} as const;
const EXCLUDED_CHANNEL_NAMES = ["嗅嗅挖金"];
const FINANCIAL_WHITELIST = new Set<string>([
  "买入","卖出","建仓","加仓","减仓","清仓","满仓","空仓","补仓",
  "追涨","杀跌","高抛","低吸","止损","止盈","套牢","解套","割肉",
  "打板","排板","撤单",
  "涨停","跌停","炸板","核按钮","翘板","天地板","地天板",
  "缩量","冲高","回落","跳水","拉升","砸盘","洗盘","吸筹","出货",
  "集合竞价","一字板","连板","断板","反包",
  "科技","半导体","芯片","集成电路","AI","人工智能","算力","大模型",
  "新能源","光伏","锂电","储能","风电","核电",
  "医药","中药","医疗器械",
  "白酒","消费","汽车","新能源车",
  "房地产","银行","保险","券商",
  "军工","国防","农业",
  "电力","特高压","虚拟电厂",
  "钢铁","煤炭","有色","稀土","铜","铝",
  "化工","石油","油气",
  "游戏","影视","教育","旅游",
  "环保","碳中和","数字经济","信创","网络安全",
  "黑天鹅","暴雷","违约","ST","戴帽","摘帽",
  "并购","重组","定增","可转债","IPO","上市","解禁",
  "业绩","财报","年报","分红","政策","监管","制裁",
  "趋势","波段","短线","中线","题材","概念","龙头","主线",
  "分化","跷跷板",
  "突破","均线","金叉","死叉","换手",
  "美联储","央行","关税","贸易战","通胀","降息","加息",
  ...(stockNamesData.names || []),
]);
const BLOCKLIST = new Set([
  "竞价","仓位","持仓","放量","筹码","支撑","退市","压力","轮动",
  "市场","公司","股份","需求","软件","应用",
  "一个","就是","都是","群友","各位","今天","昨天","明天","周五","周一",
  "目前","已经","这个","那个","老师","廖峥","杰哥","大成","洪灏","0%","1%","-0%",
]);

function extractWords(text: string): string[] {
  if (!text) return [];
  const cleaned = text
    .replace(/[：:][^。！？\n]*/g, "")
    .replace(/^[老某各][师人说好各位朋友们]/g, "");
  const results: string[] = [];
  const segments = cleaned.split(/[，。！？；：、""''《》【】（()）\n\r\s,.!?;:"'()[\]\s]+/);
  for (const segment of segments) {
    if (!segment || segment.length < 2) continue;
    const chars = segment.split("").filter((c) => c.trim());
    for (let i = 0; i < chars.length; i++) {
      for (let len = 2; len <= 4 && i + len <= chars.length; len++) {
        results.push(chars.slice(i, i + len).join(""));
      }
    }
  }
  return results;
}
function isValidWord(w: string) {
  if (BLOCKLIST.has(w)) return false;
  return FINANCIAL_WHITELIST.has(w);
}

async function recompute(scope: WordCloudScope): Promise<{ word: string; count: number }[]> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const messages = await prisma.message.findMany({
    where: {
      createdAt: { gte: today },
      channel: scope === "research"
        ? { isActive: true, category: "research", name: { notIn: EXCLUDED_CHANNEL_NAMES } }
        : {
            isActive: true,
            isListed: true,
            name: { notIn: EXCLUDED_CHANNEL_NAMES },
            OR: [{ category: null }, { category: { not: "research" } }],
          },
    },
    select: { content: true },
  });
  const wordCounts = new Map<string, number>();
  for (const msg of messages) {
    if (!msg.content) continue;
    for (const w of extractWords(msg.content)) {
      if (isValidWord(w)) wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
    }
  }
  return Array.from(wordCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, WORD_CLOUD_LIMIT)
    .map(([word, count]) => ({ word, count }));
}

// Called by Linux cron on the Debian server. Bearer-secret protects against
// random hits; set CRON_SECRET in /opt/msgflow/msgflowweb.env.
export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "CRON_SECRET");
  if (authError) return authError;

  try {
    const nowIso = new Date().toISOString();
    const results = await Promise.all(WORD_CLOUD_SCOPES.map(async (scope) => {
      const words = await recompute(scope);
      const cache = WORD_CLOUD_CACHE[scope];
      if (words.length > 0) {
        await prisma.$transaction([
          prisma.systemSettings.upsert({
            where: { key: cache.wordsKey },
            update: { value: JSON.stringify(words) },
            create: {
              key: cache.wordsKey,
              value: JSON.stringify(words),
              description: cache.description,
            },
          }),
          prisma.systemSettings.upsert({
            where: { key: cache.updatedAtKey },
            update: { value: nowIso },
            create: {
              key: cache.updatedAtKey,
              value: nowIso,
              description: "Word cloud cache time",
            },
          }),
        ]);
      }
      return [scope, words.length] as const;
    }));
    const wordCounts = Object.fromEntries(results);
    if (wordCounts.market === 0 && wordCounts.research === 0) {
      await prisma.$transaction([
        prisma.systemSettings.upsert({
          where: { key: "word_cloud_updated_at" },
          update: { value: nowIso },
          create: {
            key: "word_cloud_updated_at",
            value: nowIso,
            description: "Word cloud cache time",
          },
        }),
        prisma.systemSettings.upsert({
          where: { key: "word_cloud_research_updated_at" },
          update: { value: nowIso },
          create: {
            key: "word_cloud_research_updated_at",
            value: nowIso,
            description: "Word cloud cache time",
          },
        }),
      ]);
    }
    return NextResponse.json({
      success: true,
      wordCount: wordCounts.market ?? 0,
      wordCounts,
      updatedAt: nowIso,
    });
  } catch (error) {
    console.error("[wordcloud-cron] recompute failed:", error);
    return NextResponse.json({ error: "recompute failed" }, { status: 500 });
  }
}
