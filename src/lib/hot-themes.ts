import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { gatherTodayMaterial, tradingDayStartUtc } from "@/lib/today-material";
import { buildThemesMessages } from "@/lib/hot-themes-prompt";
import { quickDeAI } from "@/lib/xiaohongshu-formatter";

/**
 * AI 题材「一图看懂」编排层。今日材料 → LLM 聚类 → 容错解析 → 按小时缓存(失败不缓存)。
 * 合规:只聚合呈现题材/个股,固定附风险免责。
 */

export const THEMES_DISCLAIMER =
  "本卡仅聚合呈现各 KOL / 机构讨论的热门题材与所涉个股,不构成任何投资建议或推荐。市场有风险,决策需独立判断。";

export interface HotTheme {
  name: string;
  heat: string;
  explain: string;
  stocks: string[];
}

export interface HotThemes {
  date: string;
  found: boolean;
  themes: HotTheme[];
  messageCount: number;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 2 * 60 * 60;

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function empty(date: string, count: number): HotThemes {
  return { date, found: false, themes: [], messageCount: count, asOf: new Date().toISOString(), disclaimer: THEMES_DISCLAIMER };
}

class ThemesSoftFail extends Error {
  constructor(public result: HotThemes) {
    super("themes_soft_fail");
  }
}

async function build(date: string): Promise<HotThemes> {
  // 严格对齐当天交易日:北京今天 09:00 → 现在。
  const { material, count } = await gatherTodayMaterial({ since: tradingDayStartUtc(), max: 110 });
  if (count === 0) return empty(date, 0);

  const llm = await callLLM({
    messages: buildThemesMessages(date, material),
    purpose: "hot_themes",
    maxTokens: 1600,
    temperature: 0.4,
  });
  if (!llm.ok) return empty(date, count);

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return empty(date, count);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return empty(date, count);
  }
  const themesRaw = Array.isArray(obj.themes) ? obj.themes : [];
  const themes: HotTheme[] = themesRaw
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return {
        name: String(o.name ?? "").replace(/\s+/g, " ").trim(),
        heat: String(o.heat ?? "一般").replace(/\s+/g, " ").trim(),
        explain: String(o.explain ?? "").replace(/\s+/g, " ").trim(),
        stocks: Array.isArray(o.stocks)
          ? o.stocks.map((y) => String(y ?? "").trim()).filter(Boolean).slice(0, 5)
          : [],
      };
    })
    .filter((t) => t.name && t.explain)
    .slice(0, 5);

  // 去AI化处理 explain 字段
  const deAIThemes = await Promise.all(
    themes.map(async (t) => ({
      ...t,
      explain: await quickDeAI(t.explain, true),
    }))
  );

  return {
    date,
    found: deAIThemes.length > 0,
    themes: deAIThemes,
    messageCount: count,
    asOf: new Date().toISOString(),
    disclaimer: THEMES_DISCLAIMER,
  };
}

export async function getHotThemes(): Promise<HotThemes> {
  const now = new Date();
  const date = beijingDate(now);
  const hourBucket = now.toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:hot-themes:v1:${date}:${hourBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await build(date);
      if (!r.found) throw new ThemesSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof ThemesSoftFail) return err.result;
    throw err;
  }
}
