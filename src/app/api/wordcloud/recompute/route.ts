import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";

const WORD_CLOUD_LIMIT = 50;

// Chinese stopwords
const STOPWORDS = new Set([
  "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "一个",
  "上", "也", "很", "到", "说", "要", "去", "你", "会", "着", "没有", "看", "好",
  "自己", "这", "那", "他", "她", "它", "们", "这个", "那个", "什么", "怎么",
  "为什么", "哪", "吗", "呢", "吧", "啊", "哦", "嗯", "啦", "嘛", "呀",
  "可以", "能", "还", "更", "最", "被", "把", "让", "给", "但", "却", "而",
  "如果", "因为", "所以", "虽然", "但是", "然后", "并且", "或者", "以及",
  "等", "等等", "中", "对", "从", "向", "以", "及", "其", "于", "为", "与",
  "将", "被", "按", "通过", "根据", "按照", "关于", "对于", "作为",
  "其实", "可能", "应该", "已经", "需要", "必须", "只能", "只要", "只有",
  // Vague-intent words excluded per product decision
  "竞价", "仓位", "持仓",
  "放量", "筹码", "支撑", "退市", "压力", "轮动",
]);

// Channels to exclude from word cloud calculation entirely
const EXCLUDED_CHANNEL_NAMES = ["嗅嗅挖金"];

// Extract n-grams from Chinese text
function extractNgrams(text: string, minLen = 2, maxLen = 4): string[] {
  const results: string[] = [];
  const sentences = text.split(/[，。！？；：、""''《》【】（()）\n\r\s]+/);

  for (const sentence of sentences) {
    const chars = sentence.split("").filter(c => c.trim());
    for (let i = 0; i < chars.length; i++) {
      for (let len = minLen; len <= maxLen && i + len <= chars.length; len++) {
        const ngram = chars.slice(i, i + len).join("");
        results.push(ngram);
      }
    }
  }
  return results;
}

function isNoiseWord(word: string): boolean {
  if (word.length < 2) return true;
  if (/^\d+$/.test(word)) return true;
  if (/^[a-zA-Z]+$/.test(word)) return true;
  if (/^\d/.test(word)) return true;
  for (const sw of STOPWORDS) {
    if (word.includes(sw) && word.length <= 3) return true;
  }
  return false;
}

export async function POST() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const messages = await prisma.message.findMany({
      where: {
        createdAt: { gte: today },
        channel: { name: { notIn: EXCLUDED_CHANNEL_NAMES } },
      },
      select: { content: true },
    });

    const wordCounts = new Map<string, number>();

    for (const msg of messages) {
      if (!msg.content) continue;
      const ngrams = extractNgrams(msg.content);
      for (const word of ngrams) {
        if (isNoiseWord(word)) continue;
        wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
      }
    }

    const topWords = Array.from(wordCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, WORD_CLOUD_LIMIT)
      .map(([word, count]) => ({ word, count }));

    await prisma.systemSettings.upsert({
      where: { key: "word_cloud" },
      update: { value: JSON.stringify(topWords) },
      create: {
        key: "word_cloud",
        value: JSON.stringify(topWords),
        description: "Today's top 50 high-frequency words",
      },
    });

    await prisma.systemSettings.upsert({
      where: { key: "word_cloud_updated_at" },
      update: { value: new Date().toISOString() },
      create: {
        key: "word_cloud_updated_at",
        value: new Date().toISOString(),
        description: "Last update time for word cloud",
      },
    });

    return NextResponse.json({ success: true, words: topWords });
  } catch (error) {
    console.error("WordCloud recompute error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
