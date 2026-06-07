import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import stockNamesData from "../../../../stock_names.json";

// Whitelist Set for fast O(1) lookup
const FINANCIAL_WHITELIST = new Set([
  // Core trading actions
  "买入", "卖出", "建仓", "加仓", "减仓", "清仓", "满仓", "空仓", "补仓",
  "追涨", "杀跌", "高抛", "低吸", "止损", "止盈", "套牢", "解套", "割肉",
  "打板", "排板", "撤单",
  // Market events
  "涨停", "跌停", "炸板", "核按钮", "翘板", "天地板", "地天板",
  "缩量", "冲高", "回落", "跳水", "拉升", "砸盘", "洗盘", "吸筹", "出货",
  "集合竞价", "一字板", "连板", "断板", "反包",
  // Sectors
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
  // Events
  "黑天鹅", "暴雷", "违约", "ST", "戴帽", "摘帽",
  "并购", "重组", "定增", "可转债", "IPO", "上市", "解禁",
  "业绩", "财报", "年报", "分红", "政策", "监管", "制裁",
  // Trading patterns
  "趋势", "波段", "短线", "中线", "题材", "概念", "龙头", "主线",
  "分化", "跷跷板",
  // Technical
  "突破", "均线", "金叉", "死叉", "换手",
  // Macro
  "美联储", "央行", "关税", "贸易战", "通胀", "降息", "加息",
  // Common stock names
  ...(stockNamesData.names || []),
]);

// Blocklist
const BLOCKLIST = new Set([
  "竞价", "仓位", "持仓",
  "放量", "筹码", "支撑", "退市", "压力", "轮动",
  "市场", "公司", "股份", "需求", "软件", "应用",
  "一个", "就是", "都是", "群友", "各位",
  "今天", "昨天", "明天", "周五", "周一", "目前", "已经", "这个", "那个",
  "老师", "廖峥", "杰哥", "大成", "洪灏",
  "0%", "1%", "-0%",
]);

// Build efficient regex: match any 2-4 char word from whitelist
// Pattern: word1|word2|word3... (up to reasonable length to avoid regex overflow)
const WHITELIST_ARRAY = Array.from(FINANCIAL_WHITELIST).filter(w => w.length >= 2);

// Channels to exclude from word cloud calculation entirely
const EXCLUDED_CHANNEL_NAMES = ["嗅嗅挖金"];
const WHITELIST_REGEX = new RegExp(
  WHITELIST_ARRAY.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "g"
);

function extractWords(text: string): string[] {
  if (!text) return [];

  // Remove speaker patterns: "老师说：", "xxx:", etc.
  const cleaned = text
    .replace(/[：:][^。！？\n]*/g, "")
    .replace(/^[老某各][师人说好各位朋友们]/g, "");

  const results: string[] = [];
  // Split by Chinese punctuation and common separators
  const segments = cleaned.split(/[，。！？；：、""''《》【】（()）\n\r\s,.!?;:"'()[\]\s]+/);

  for (const segment of segments) {
    if (!segment || segment.length < 2) continue;
    const chars = segment.split("").filter(c => c.trim());
    for (let i = 0; i < chars.length; i++) {
      for (let len = 2; len <= 4 && i + len <= chars.length; len++) {
        results.push(chars.slice(i, i + len).join(""));
      }
    }
  }

  return results;
}

function isValidWord(word: string): boolean {
  if (BLOCKLIST.has(word)) return false;
  return FINANCIAL_WHITELIST.has(word);
}

async function calculateWordCloud(): Promise<{ word: string; count: number }[]> {
  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    // Fetch all today's messages in one query, joining each row with
    // string_agg of its successful image-OCR texts. Most 飞书 messages
    // are screenshots with a short caption ("看图" / "如图" etc.), so
    // scanning only `content` would just count the boilerplate and
    // miss the actual market vocabulary living in MessageImage.ocrText.
    const messages = await prisma.$queryRaw<
      { content: string | null; ocrText: string | null }[]
    >`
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
      WHERE m."createdAt" >= ${today}
        AND c."isActive" = true
        AND c."isListed" = true
        AND c."name" NOT IN (${Prisma.join(EXCLUDED_CHANNEL_NAMES)})
    `;

    if (messages.length === 0) return [];

    const wordCounts = new Map<string, number>();

    // Single pass: extract words and count
    for (const msg of messages) {
      // Concatenate caption + image OCR so the real market vocabulary
      // hidden inside screenshots gets counted too.
      const text = [msg.content, msg.ocrText].filter(Boolean).join("\n");
      if (!text) continue;

      // Extract n-grams (2-4 chars)
      const ngrams = extractWords(text);
      for (const word of ngrams) {
        if (isValidWord(word)) {
          wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
        }
      }

      // Also scan with whitelist regex for multi-char phrases that might be missed
      const matches = text.matchAll(WHITELIST_REGEX);
      for (const match of matches) {
        const word = match[0];
        if (word.length >= 2 && !BLOCKLIST.has(word)) {
          wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
        }
      }
    }

    const filtered = Array.from(wordCounts.entries())
      .filter(([word]) => isValidWord(word))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([word, count]) => ({ word, count }));

    return filtered;
  } catch (error) {
    console.error("WordCloud error:", error);
    return [];
  }
}

async function recomputeAndPersist(): Promise<{ word: string; count: number }[] | null> {
  const words = await calculateWordCloud();
  if (words.length === 0) return null;
  const nowIso = new Date().toISOString();
  await prisma.$transaction([
    prisma.systemSettings.upsert({
      where: { key: "word_cloud" },
      update: { value: JSON.stringify(words) },
      create: { key: "word_cloud", value: JSON.stringify(words), description: "Top 20 high-frequency words" },
    }),
    prisma.systemSettings.upsert({
      where: { key: "word_cloud_updated_at" },
      update: { value: nowIso },
      create: { key: "word_cloud_updated_at", value: nowIso, description: "Word cloud cache time" },
    }),
  ]);
  return words;
}

// In-flight dedup: if a recompute is already running, callers share the
// same promise instead of triggering N parallel recomputes. (Only useful
// within a single warm lambda instance — Vercel resets module state on
// cold start, but the dedup still helps during traffic bursts.)
let inflight: Promise<{ word: string; count: number }[] | null> | null = null;

// 1-min TTL. The /api/cron/wordcloud Vercel cron (Hobby plan limit: once
// per day) is too infrequent to keep the cache fresh, so the GET handler
// is the primary refresh path: any visitor after the TTL triggers a
// sync recompute (1-3s on a busy day) and is the new cache holder.
const CACHE_TTL_MS = 60 * 1000;

export async function GET() {
  try {
    // Single round-trip: fetch both cache keys in parallel-friendly order
    const settings = await prisma.systemSettings.findMany({
      where: { key: { in: ["word_cloud", "word_cloud_updated_at"] } },
    });
    const cloudEntry = settings.find((s) => s.key === "word_cloud");
    const updatedAtEntry = settings.find((s) => s.key === "word_cloud_updated_at");

    const cacheAge = updatedAtEntry
      ? Date.now() - new Date(updatedAtEntry.value).getTime()
      : Infinity;
    const isCacheValid = cacheAge < CACHE_TTL_MS;

    // Hot path: cache is fresh, return immediately.
    if (isCacheValid && cloudEntry) {
      return NextResponse.json(
        {
          words: JSON.parse(cloudEntry.value),
          updatedAt: updatedAtEntry!.value,
          cached: true,
        },
        {
          headers: {
            "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300",
          },
        }
      );
    }

    // Cache exists but is stale: serve stale immediately + kick off a
    // deduped background recompute. Next visitor after it finishes
    // gets fresh data within CACHE_TTL_MS.
    if (cloudEntry && updatedAtEntry && !inflight) {
      // Best-effort fire-and-forget. Vercel may terminate the lambda
      // after the response, in which case the next visitor's stale
      // request will fall through to the sync recompute path below.
      inflight = recomputeAndPersist()
        .catch((e) => {
          console.error("WordCloud background recompute failed:", e);
          return null;
        })
        .finally(() => {
          inflight = null;
        });
    }

    if (cloudEntry && updatedAtEntry) {
      return NextResponse.json(
        {
          words: JSON.parse(cloudEntry.value),
          updatedAt: updatedAtEntry.value,
          cached: true,
          stale: true,
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    // No cache at all (first request of the day, or after a wipe),
    // OR the previous background recompute is still running. We can't
    // dedup across cold starts so the first visitor after a cold start
    // blocks for the full recompute. Subsequent visitors share inflight.
    if (inflight) {
      const words = await inflight;
      const updatedAtEntryFresh = await prisma.systemSettings.findUnique({
        where: { key: "word_cloud_updated_at" },
      });
      return NextResponse.json(
        {
          words: words ?? [],
          updatedAt: updatedAtEntryFresh?.value ?? new Date().toISOString(),
          cached: words != null,
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const fresh = await recomputeAndPersist();
    const nowIso = new Date().toISOString();
    return NextResponse.json(
      { words: fresh ?? [], updatedAt: nowIso, cached: false },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("WordCloud API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
