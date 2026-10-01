import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { buildRecapMessages } from "@/lib/market-recap-prompt";
import { gatherTodayMaterial, tradingDayStartUtc } from "@/lib/today-material";
import { quickDeAI } from "@/lib/xiaohongshu-formatter";

/**
 * AI 盘后复盘卡 —— 编排层。
 *   取当天盘面讨论 → LLM 人话复盘 → 容错解析 → 按天缓存(失败不缓存,LLM 恢复即自愈)。
 * 合规:只客观复盘 + 聚合观点,固定附风险免责。
 */

export const RECAP_DISCLAIMER =
  "本卡为盘后信息聚合复盘,仅呈现各 KOL / 机构公开观点,不构成任何投资建议或涨跌预测。市场有风险,决策需独立判断。";

export interface MarketRecap {
  date: string;
  found: boolean;
  overview: string;
  sectors: { name: string; why: string }[];
  tomorrow: string[];
  risks: string[];
  messageCount: number;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 2 * 60 * 60;

function beijingDateLabel(d: Date): string {
  const bj = new Date(d.getTime() + 8 * 3600_000);
  return bj.toISOString().slice(0, 10);
}

function strArray(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => String(x ?? "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, max);
}

function emptyRecap(date: string, count: number, overview?: string): MarketRecap {
  return {
    date,
    found: false,
    overview: overview ?? "今天各群盘面讨论较少,暂时给不出有效复盘。",
    sectors: [],
    tomorrow: [],
    risks: [],
    messageCount: count,
    asOf: new Date().toISOString(),
    disclaimer: RECAP_DISCLAIMER,
  };
}

class RecapSoftFail extends Error {
  constructor(public result: MarketRecap) {
    super("recap_soft_fail");
  }
}

async function buildRecap(date: string): Promise<MarketRecap> {
  // 严格对齐当天交易日:北京今天 09:00 → 现在(避免早上打开混进昨晚)。
  const { material, count } = await gatherTodayMaterial({ since: tradingDayStartUtc(), max: 80 });
  if (count === 0) return emptyRecap(date, 0);

  const llm = await callLLM({
    messages: buildRecapMessages(date, material),
    purpose: "market_recap",
    maxTokens: 1600,
    temperature: 0.4,
  });
  if (!llm.ok) return emptyRecap(date, count, "今天有盘面讨论,但复盘生成暂时失败,请稍后再试。");

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return emptyRecap(date, count);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return emptyRecap(date, count);
  }
  const sectorsRaw = Array.isArray(obj.sectors) ? obj.sectors : [];
  const sectors = sectorsRaw
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return { name: String(o.name ?? "").trim(), why: String(o.why ?? "").replace(/\s+/g, " ").trim() };
    })
    .filter((x) => x.name && x.why)
    .slice(0, 5);

  // 去AI化处理：overview, sectors.why, tomorrow, risks
  const overview = String(obj.overview ?? "").replace(/\s+/g, " ").trim() || "今天各群盘面复盘见下。";
  const deAIOverview = await quickDeAI(overview, true);

  const deAISectors = await Promise.all(
    sectors.map(async (s) => ({
      name: s.name,
      why: await quickDeAI(s.why, true),
    }))
  );

  const tomorrowRaw = strArray(obj.tomorrow, 4);
  const deAITomorrow = await Promise.all(
    tomorrowRaw.map((t) => quickDeAI(t, true))
  );

  const risksRaw = strArray(obj.risks, 4);
  const deAIRisks = await Promise.all(
    risksRaw.map((r) => quickDeAI(r, true))
  );

  return {
    date,
    found: true,
    overview: deAIOverview,
    sectors: deAISectors,
    tomorrow: deAITomorrow,
    risks: deAIRisks,
    messageCount: count,
    asOf: new Date().toISOString(),
    disclaimer: RECAP_DISCLAIMER,
  };
}

export async function getMarketRecap(): Promise<MarketRecap> {
  const now = new Date();
  const date = beijingDateLabel(now);
  const hourBucket = now.toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:market-recap:v1:${date}:${hourBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await buildRecap(date);
      if (!r.found) throw new RecapSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof RecapSoftFail) return err.result;
    throw err;
  }
}
