import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { searchStockMentions } from "@/lib/stock-mentions";
import { buildDiagnosisMessages } from "@/lib/stock-diagnosis-prompt";
import { quickDeAI } from "@/lib/xiaohongshu-formatter";

/**
 * 个股 AI 诊断卡 —— 编排层。
 *   全频道提及检索 → LLM 人话体检 → 容错解析 → 按股票+小时缓存。
 * 合规:产物只呈现"观点温度"与聚合观点,固定附风险免责;绝不含买卖建议(prompt 已约束)。
 */

export const DIAGNOSIS_DISCLAIMER =
  "本卡仅聚合呈现各 KOL / 机构的公开观点,不构成任何投资建议、买卖推荐或目标价。市场有风险,决策需独立判断。";

export interface StockDiagnosis {
  stockName: string;
  found: boolean;
  summary: string;
  temperature: string;
  temperatureScore: number;
  bullPoints: string[];
  bearPoints: string[];
  kolViews: { who: string; view: string }[];
  mentionCount: number;
  channels: string[];
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 3 * 60 * 60; // 3 小时:盘中刷几次,又能挡住突发重复请求

function clampScore(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return 50;
  return Math.max(0, Math.min(100, n));
}

function strArray(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => String(x ?? "").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, max);
}

function parseDiagnosisJson(raw: string): {
  summary: string;
  temperature: string;
  temperatureScore: number;
  bullPoints: string[];
  bearPoints: string[];
  kolViews: { who: string; view: string }[];
} | null {
  // 容错:抽出第一个 {...} 再 parse(防止模型偶尔加解释/代码块)。
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  const kolViewsRaw = Array.isArray(obj.kolViews) ? obj.kolViews : [];
  const kolViews = kolViewsRaw
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return {
        who: String(o.who ?? "").replace(/\s+/g, " ").trim(),
        view: String(o.view ?? "").replace(/\s+/g, " ").trim(),
      };
    })
    .filter((v) => v.who && v.view)
    .slice(0, 6);
  return {
    summary: String(obj.summary ?? "").replace(/\s+/g, " ").trim(),
    temperature: String(obj.temperature ?? "中性").replace(/\s+/g, " ").trim(),
    temperatureScore: clampScore(obj.temperatureScore),
    bullPoints: strArray(obj.bullPoints, 5),
    bearPoints: strArray(obj.bearPoints, 5),
    kolViews,
  };
}

function emptyDiagnosis(stockName: string): StockDiagnosis {
  return {
    stockName,
    found: false,
    summary: `最近 7 天各 KOL / 机构群里关于「${stockName}」的讨论很少,暂时给不出有效的观点体检。换个更常见的票或股票名试试。`,
    temperature: "偏冷",
    temperatureScore: 10,
    bullPoints: [],
    bearPoints: [],
    kolViews: [],
    mentionCount: 0,
    channels: [],
    asOf: new Date().toISOString(),
    disclaimer: DIAGNOSIS_DISCLAIMER,
  };
}

async function buildDiagnosis(stockName: string): Promise<StockDiagnosis> {
  const mentions = await searchStockMentions(stockName);
  if (mentions.count === 0) return emptyDiagnosis(stockName);

  const llm = await callLLM({
    messages: buildDiagnosisMessages(stockName, mentions.items.slice(0, 36)),
    purpose: "stock_diagnosis",
    maxTokens: 1400,
    temperature: 0.4,
  });
  if (!llm.ok) {
    // LLM 失败:降级为"有讨论但暂未生成体检",仍返回提及来源,不抛错。
    return {
      ...emptyDiagnosis(stockName),
      found: false,
      summary: `「${stockName}」最近有 ${mentions.count} 条讨论,但体检生成暂时失败,请稍后再试。`,
      mentionCount: mentions.count,
      channels: mentions.channels,
    };
  }
  const parsed = parseDiagnosisJson(llm.content);
  if (!parsed) return { ...emptyDiagnosis(stockName), mentionCount: mentions.count, channels: mentions.channels };

  // 去AI化处理
  const deAISummary = await quickDeAI(parsed.summary || `各群最近讨论了「${stockName}」,观点见下。`, true);
  const deAIBullPoints = await Promise.all(parsed.bullPoints.map((p) => quickDeAI(p, true)));
  const deAIBearPoints = await Promise.all(parsed.bearPoints.map((p) => quickDeAI(p, true)));
  const deAIKolViews = await Promise.all(
    parsed.kolViews.map(async (kv) => ({
      who: kv.who,
      view: await quickDeAI(kv.view, true),
    }))
  );

  return {
    stockName,
    found: true,
    summary: deAISummary,
    temperature: parsed.temperature || "中性",
    temperatureScore: parsed.temperatureScore,
    bullPoints: deAIBullPoints,
    bearPoints: deAIBearPoints,
    kolViews: deAIKolViews,
    mentionCount: mentions.count,
    channels: mentions.channels,
    asOf: new Date().toISOString(),
    disclaimer: DIAGNOSIS_DISCLAIMER,
  };
}

// 失败结果不入缓存:loader 抛出 → cachedJson 不写缓存,LLM 恢复后下次请求即自愈。
class DiagnosisSoftFail extends Error {
  constructor(public result: StockDiagnosis) {
    super("diagnosis_soft_fail");
  }
}

export async function getStockDiagnosis(stockName: string): Promise<StockDiagnosis> {
  const name = String(stockName ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (name.length < 2) return emptyDiagnosis(name);
  const dayBucket = new Date().toISOString().slice(0, 13); // 按"小时"分桶,配合 3h TTL
  try {
    return await cachedJson(`ai:stock-diagnosis:v1:${name}:${dayBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await buildDiagnosis(name);
      if (!r.found) throw new DiagnosisSoftFail(r);
      return r;
    });
  } catch (e) {
    if (e instanceof DiagnosisSoftFail) return e.result;
    throw e;
  }
}
