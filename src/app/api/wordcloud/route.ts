import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import nodejieba from "nodejieba";

// Chinese stopwords to filter
const STOPWORDS = new Set([
  "的", "了", "在", "是", "我", "有", "和", "就", "不", "人", "都", "一", "一个",
  "上", "也", "很", "到", "说", "要", "去", "你", "会", "着", "没有", "看", "好",
  "自己", "这", "那", "他", "她", "它", "们", "这个", "那个", "什么", "怎么",
  "为什么", "哪", "吗", "呢", "吧", "啊", "哦", "嗯", "啦", "嘛", "呀",
  "可以", "能", "还", "更", "最", "被", "把", "让", "给", "但", "却", "而",
  "如果", "因为", "所以", "虽然", "但是", "然后", "并且", "或者", "以及",
  "等", "等等", "中", "对", "从", "向", "以", "及", "其", "于", "为", "与",
  "将", "把", "被", "按", "通过", "根据", "按照", "关于", "对于", "作为",
  "其实", "可能", "应该", "已经", "需要", "必须", "只能", "只要", "只有",
]);

// Additional noise patterns to filter
const NOISE_PATTERNS = [
  /^[a-zA-Z0-9]+$/,  // Pure English/numbers
  /^\d+$/,            // Pure numbers
  /^[【】\[\]（）()【】]+$/,  // Brackets only
  /^[，。、！？：；""''《》<>【】]+$/,  // Punctuation only
  /^[\s\n]+$/,        // Whitespace only
];

function isNoiseWord(word: string): boolean {
  if (word.length < 2) return true;
  if (STOPWORDS.has(word)) return true;
  for (const pattern of NOISE_PATTERNS) {
    if (pattern.test(word)) return true;
  }
  return false;
}

function calculateWordCloud(): Promise<{ word: string; count: number }[]> {
  return new Promise(async (resolve) => {
    try {
      // Get today's messages (after 0:00 AM)
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const messages = await prisma.message.findMany({
        where: {
          createdAt: { gte: today },
        },
        select: { content: true },
      });

      const wordCounts = new Map<string, number>();

      for (const msg of messages) {
        if (!msg.content) continue;

        const words = nodejieba.cut(msg.content);
        for (const word of words) {
          if (isNoiseWord(word)) continue;
          wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
        }
      }

      // Sort by count and get top 20
      const sorted = Array.from(wordCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([word, count]) => ({ word, count }));

      resolve(sorted);
    } catch (error) {
      console.error("WordCloud calculation error:", error);
      resolve([]);
    }
  });
}

export async function GET() {
  try {
    // Check if we have cached word cloud that's less than 30 minutes old
    const cached = await prisma.systemSettings.findUnique({
      where: { key: "word_cloud_updated_at" },
    });

    const cacheAge = cached
      ? Date.now() - new Date(cached.value).getTime()
      : Infinity;

    const isCacheValid = cacheAge < 30 * 60 * 1000; // 30 minutes

    if (isCacheValid) {
      const wordCloudSetting = await prisma.systemSettings.findUnique({
        where: { key: "word_cloud" },
      });

      if (wordCloudSetting) {
        return NextResponse.json({
          words: JSON.parse(wordCloudSetting.value),
          updatedAt: cached?.value,
          cached: true,
        });
      }
    }

    // Calculate fresh word cloud
    const words = await calculateWordCloud();

    // Cache the result
    await prisma.systemSettings.upsert({
      where: { key: "word_cloud" },
      update: { value: JSON.stringify(words) },
      create: {
        key: "word_cloud",
        value: JSON.stringify(words),
        description: "Today's top 20 high-frequency words from messages",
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

    return NextResponse.json({
      words,
      updatedAt: new Date().toISOString(),
      cached: false,
    });
  } catch (error) {
    console.error("WordCloud API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}