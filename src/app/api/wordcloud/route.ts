import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import stockNamesData from "../../../../stock_names.json";

// Only keep words in this whitelist - everything else is filtered out
const FINANCIAL_WHITELIST = new Set([
  // Core trading actions
  "买入", "卖出", "建仓", "加仓", "减仓", "清仓", "持仓", "仓位", "满仓", "空仓", "补仓",
  "追涨", "杀跌", "高抛", "低吸", "止损", "止盈", "套牢", "解套", "割肉",
  "打板", "排板", "撤单",
  // Market events
  "涨停", "跌停", "炸板", "核按钮", "翘板", "天地板", "地天板",
  "放量", "缩量", "冲高", "回落", "跳水", "拉升", "砸盘", "洗盘", "吸筹", "出货",
  "竞价", "集合竞价", "一字板", "连板", "断板", "反包",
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
  "黑天鹅", "暴雷", "违约", "退市", "ST", "戴帽", "摘帽",
  "并购", "重组", "定增", "可转债", "IPO", "上市", "解禁",
  "业绩", "财报", "年报", "分红", "政策", "监管", "制裁",
  // Trading patterns
  "趋势", "波段", "短线", "中线", "题材", "概念", "龙头", "主线", "轮动",
  "分化", "跷跷板",
  // Technical
  "突破", "支撑", "压力", "均线", "金叉", "死叉", "筹码", "换手",
  // Macro
  "美联储", "央行", "关税", "贸易战", "通胀", "降息", "加息",
  // Common stock names - from Sina A-share list
  ...(stockNamesData.names || []),
]);

// Blocklist - explicitly exclude these even if they somehow pass
const BLOCKLIST = new Set([
  "市场", "公司", "股份", "需求", "软件", "应用",
  "一个", "就是", "都是", "群友", "各位",
  "今天", "昨天", "明天", "周五", "周一", "目前", "已经", "这个", "那个",
  "老师", "廖峥", "杰哥", "大成", "洪灏",
  "0%", "1%", "-0%", "Vera",
]);

function extractWords(text: string): string[] {
  // Remove speaker patterns first: "老师说：", "xxx:", etc.
  let cleaned = text.replace(/[：:][^。！？\n]*/g, '');
  cleaned = cleaned.replace(/^[老某各][师人说好各位朋友们]/g, '');

  const results: string[] = [];
  const segments = cleaned.split(/[，。！？；：、""''《》【】（()）\n\r\s,.!?;:"'()[\]\s]+/);

  for (const segment of segments) {
    if (!segment || segment.length < 2) continue;
    const chars = segment.split("").filter(c => c.trim());
    for (let i = 0; i < chars.length; i++) {
      for (let len = 2; len <= 4 && i + len <= chars.length; len++) {
        const word = chars.slice(i, i + len).join("");
        results.push(word);
      }
    }
  }

  return results;
}

function isValidWord(word: string, count: number): boolean {
  // Must be in whitelist
  if (!FINANCIAL_WHITELIST.has(word)) return false;

  // Explicit blocklist
  if (BLOCKLIST.has(word)) return false;

  return true;
}

function calculateWordCloud(): Promise<{ word: string; count: number }[]> {
  return new Promise(async (resolve) => {
    try {
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const messages = await prisma.message.findMany({
        where: { createdAt: { gte: today } },
        select: { content: true },
      });

      const wordCounts = new Map<string, number>();

      for (const msg of messages) {
        if (!msg.content) continue;
        const words = extractWords(msg.content);
        for (const word of words) {
          if (isValidWord(word, 0)) {
            wordCounts.set(word, (wordCounts.get(word) || 0) + 1);
          }
        }
      }

      // Also add bigrams from whitelist that appear as substrings
      for (const whitelistWord of FINANCIAL_WHITELIST) {
        if (whitelistWord.length >= 3) {
          for (const msg of messages) {
            if (!msg.content) continue;
            if (msg.content.includes(whitelistWord)) {
              wordCounts.set(whitelistWord, (wordCounts.get(whitelistWord) || 0) + 1);
            }
          }
        }
      }

      const filtered = Array.from(wordCounts.entries())
        .filter(([word]) => isValidWord(word, wordCounts.get(word) || 0))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 20)
        .map(([word, count]) => ({ word, count }));

      resolve(filtered);
    } catch (error) {
      console.error("WordCloud error:", error);
      resolve([]);
    }
  });
}

export async function GET() {
  try {
    const cached = await prisma.systemSettings.findUnique({
      where: { key: "word_cloud_updated_at" },
    });

    const cacheAge = cached ? Date.now() - new Date(cached.value).getTime() : Infinity;
    const isCacheValid = cacheAge < 30 * 60 * 1000;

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

    const words = await calculateWordCloud();

    await prisma.systemSettings.upsert({
      where: { key: "word_cloud" },
      update: { value: JSON.stringify(words) },
      create: { key: "word_cloud", value: JSON.stringify(words), description: "Today's top 20 high-frequency words from messages" },
    });

    await prisma.systemSettings.upsert({
      where: { key: "word_cloud_updated_at" },
      update: { value: new Date().toISOString() },
      create: { key: "word_cloud_updated_at", value: new Date().toISOString(), description: "Last update time for word cloud" },
    });

    return NextResponse.json({ words, updatedAt: new Date().toISOString(), cached: false });
  } catch (error) {
    console.error("WordCloud API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}