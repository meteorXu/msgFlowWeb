import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { gatherTodayMaterial } from "@/lib/today-material";
import { buildSentimentMessages } from "@/lib/market-sentiment-prompt";
import { quickDeAI } from "@/lib/xiaohongshu-formatter";

/**
 * AI 情绪温度计人话版编排层。涨跌停温度 + 今日材料 → LLM → 容错解析 → 按小时缓存(失败不缓存)。
 * 合规:只客观描述情绪 + 风险心态提醒,固定附免责。
 */
export const SENTIMENT_DISCLAIMER =
  "本卡为市场情绪客观描述与风险提醒,不构成任何投资建议或涨跌预测。市场有风险,决策需独立判断。";

export interface MarketSentiment {
  date: string;
  found: boolean;
  mood: string;
  summary: string;
  tips: string[];
  up: number; // 涨停/上涨数
  down: number; // 跌停/下跌数
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 60 * 60;
const MOOD_EMOJI: Record<string, string> = {
  亢奋: "🤩", 偏暖: "🙂", 中性: "😐", 偏冷: "🥶", 谨慎: "😟", 分歧大: "🤔",
};

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function readTemperature(): Promise<{ up: number; down: number; line: string }> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key: "stock_temperature" } });
    if (!row) return { up: 0, down: 0, line: "暂无涨跌停数据" };
    const obj = JSON.parse(row.value) as Record<string, unknown>;
    const up = Number(obj.gt0 ?? 0);
    const down = Number(obj.lt0 ?? 0);
    return { up, down, line: `上涨/涨停 ${up} 家,下跌/跌停 ${down} 家(昨收口径)` };
  } catch {
    return { up: 0, down: 0, line: "暂无涨跌停数据" };
  }
}

export function sentimentEmoji(mood: string): string {
  return MOOD_EMOJI[mood] ?? "😐";
}

function empty(date: string, up: number, down: number, summary?: string): MarketSentiment {
  return {
    date,
    found: false,
    mood: "中性",
    summary: summary ?? "今天数据不足,暂时给不出有效的情绪播报。",
    tips: [],
    up,
    down,
    asOf: new Date().toISOString(),
    disclaimer: SENTIMENT_DISCLAIMER,
  };
}

class SentimentSoftFail extends Error {
  constructor(public result: MarketSentiment) {
    super("sentiment_soft_fail");
  }
}

async function build(date: string): Promise<MarketSentiment> {
  const temp = await readTemperature();
  const { material, count } = await gatherTodayMaterial({ max: 50, perMsgLen: 180 });
  if (count === 0 && temp.up === 0 && temp.down === 0) return empty(date, temp.up, temp.down);

  const llm = await callLLM({
    messages: buildSentimentMessages(date, temp.line, material || "(今日讨论较少)"),
    purpose: "market_sentiment",
    maxTokens: 700,
    temperature: 0.4,
  });
  if (!llm.ok) return empty(date, temp.up, temp.down, "情绪播报暂时生成失败,请稍后再试。");

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return empty(date, temp.up, temp.down);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return empty(date, temp.up, temp.down);
  }

  // 去AI化处理
  const deAISummary = await quickDeAI(String(obj.summary ?? "").replace(/\s+/g, " ").trim() || "今日市场情绪见下。", true);
  const tipsRaw = Array.isArray(obj.tips)
    ? obj.tips.map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 3)
    : [];
  const deAITips = await Promise.all(tipsRaw.map((t) => quickDeAI(t, true)));

  return {
    date,
    found: true,
    mood: String(obj.mood ?? "中性").replace(/\s+/g, " ").trim() || "中性",
    summary: deAISummary,
    tips: deAITips,
    up: temp.up,
    down: temp.down,
    asOf: new Date().toISOString(),
    disclaimer: SENTIMENT_DISCLAIMER,
  };
}

export async function getMarketSentiment(): Promise<MarketSentiment> {
  const now = new Date();
  const date = beijingDate(now);
  const hourBucket = now.toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:market-sentiment:v1:${date}:${hourBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await build(date);
      if (!r.found) throw new SentimentSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof SentimentSoftFail) return err.result;
    throw err;
  }
}
