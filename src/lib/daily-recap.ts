import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { logError, logInfo, logWarn } from "@/lib/server-log";
import { fetchMarketSnapshot, type MarketSnapshot } from "@/lib/market-data";
import {
  buildDailyRecapMessages,
  buildMarketFactSheet,
} from "@/lib/daily-recap-prompt";
import type {
  DailyRecapReport,
  RecapConclusion,
  RecapLine,
  RecapSector,
  RecapSide,
} from "@/lib/daily-recap-types";
import { gatherTodayMaterial, tradingDayStartUtc } from "@/lib/today-material";
import { extractJsonObject } from "@/lib/json-extract";
import { finishReportRun, startReportRun } from "@/lib/report-run";

/**
 * 盘后复盘(v2)编排层。
 *   行情事实(东方财富/腾讯/新浪) + 群讨论材料 → LLM 叙述 → 落 SystemSettings → 按日缓存。
 * 失败软降级:行情源缺失的字段留空,不臆造。
 */

export const DAILY_RECAP_DISCLAIMER =
  "本报告为盘后信息聚合复盘，仅呈现公开行情数据与各 KOL / 机构公开观点，不构成任何投资建议或涨跌预测。市场有风险，决策需独立判断。";

export const DAILY_RECAP_DATA_NOTE =
  "数据包含沪深京主要 A 股，个别停牌、退市整理及新股口径可能与不同终端略有差异；主力资金为行情服务方基于成交的统计口径，不代表真实持仓变化。图中观点不构成任何投资建议。";

const SETTING_PREFIX = "daily_recap_";
const REPORT_TYPE = "market_recap";
const CACHE_TTL_SECONDS = 2 * 60 * 60;

function beijingDayLabel(d: Date = new Date()): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

function beijingWeekday(d: Date = new Date()): string {
  const names = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  return names[new Date(d.getTime() + 8 * 3600_000).getUTCDay()];
}

export function dailyRecapKey(date: string): string {
  return `${SETTING_PREFIX}${date.replace(/-/g, "")}`;
}

/** 近 N 个交易日的情绪分历史(从已落库的每日报告里读) */
export async function readSentimentHistory(
  date: string,
  days = 6,
): Promise<{ date: string; score: number }[]> {
  const rows = await prisma.systemSettings.findMany({
    where: { key: { startsWith: SETTING_PREFIX } },
    orderBy: { key: "desc" },
    take: days * 3,
    select: { key: true, value: true },
  });
  const out: { date: string; score: number }[] = [];
  for (const row of rows) {
    const rawDate = row.key.slice(SETTING_PREFIX.length);
    const iso = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    if (iso >= date) continue;
    try {
      const parsed = JSON.parse(row.value) as DailyRecapReport;
      const score = Number(parsed?.sentiment?.score);
      if (Number.isFinite(score)) out.push({ date: iso, score });
    } catch {
      /* 忽略脏数据 */
    }
    if (out.length >= days) break;
  }
  return out.reverse();
}

// ------------------------------------------------------------------ 解析

function str(v: unknown, max = 600): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function lines(v: unknown, max = 4): RecapLine[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const label = str(o.label, 12);
      const text = str(o.text, 220);
      return label && text ? { label, text } : null;
    })
    .filter((x): x is RecapLine => Boolean(x))
    .slice(0, max);
}

function strArray(v: unknown, max = 4): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => str(x, 160)).filter(Boolean).slice(0, max);
}

function parseConclusions(v: unknown): RecapConclusion[] {
  if (!Array.isArray(v)) return [];
  const fallbackDims = ["指数结构", "题材结构", "风险结构"];
  return v
    .map((x, i) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const dimension = str(o.dimension, 8) || fallbackDims[i] || "";
      const headline = str(o.headline, 40);
      const detail = str(o.detail, 400);
      const tag = str(o.tag, 12);
      return headline && detail ? { dimension, headline, detail, tag } : null;
    })
    .filter((x): x is RecapConclusion => Boolean(x))
    .slice(0, 3);
}

function parseSide(v: unknown): RecapSide {
  const o = (v ?? {}) as Record<string, unknown>;
  const bullets = lines(o.bullets, 4);
  const stocks = Array.isArray(o.stocks)
    ? o.stocks
        .map((s) => {
          const so = (s ?? {}) as Record<string, unknown>;
          const name = str(so.name, 16);
          if (!name) return null;
          const pct = Number(so.changePct);
          return {
            name,
            code: str(so.code, 8),
            changePct: Number.isFinite(pct) ? pct : null,
          };
        })
        .filter((x): x is { name: string; code: string; changePct: number | null } => Boolean(x))
        .slice(0, 4)
    : [];
  return {
    title: str(o.title, 60),
    bullets: bullets.length > 0 ? bullets : [],
    stocks,
  };
}

// ------------------------------------------------------------------ 组装

function buildReport(
  date: string,
  snapshot: MarketSnapshot,
  llm: Record<string, unknown>,
  messageCount: number,
  history: { date: string; score: number }[],
): DailyRecapReport {
  const sentimentObj = (llm.sentiment ?? {}) as Record<string, unknown>;
  const llmScore = Number(sentimentObj.score);
  // 情绪分优先用量化口径(确定性),LLM 只负责定性描述
  const quantScore =
    snapshot.breadth.temperature !== null
      ? Math.round(snapshot.breadth.temperature)
      : Number.isFinite(llmScore)
        ? Math.round(llmScore)
        : 50;

  const up = snapshot.breadth.up;
  const down = snapshot.breadth.down;
  const upDownRatio =
    up !== null && down !== null ? (down > 0 ? up / down : up > 0 ? up : null) : null;

  const activeSectors: RecapSector[] = snapshot.activeSectors.map((s) => ({
    name: s.name,
    changePct: null,
    count: s.count,
  }));
  const weakSectors: RecapSector[] = snapshot.weakSectors.map((s) => ({
    name: s.name,
    changePct: null,
    count: s.count,
  }));

  const longShortObj = (llm.longShort ?? {}) as Record<string, unknown>;

  return {
    date,
    weekday: beijingWeekday(),
    title: str(llm.title, 40) || "盘后复盘",
    subtitle: str(llm.subtitle, 220),
    badges: strArray(llm.badges, 4),
    conclusions: parseConclusions(llm.conclusions),
    sentiment: {
      score: quantScore,
      label: str(sentimentObj.label, 24),
      headline: str(sentimentObj.headline, 80),
      detail: str(sentimentObj.detail, 500),
    },
    indices: snapshot.indices,
    marketTurnover: snapshot.marketTurnover,
    turnoverDeltaText: str(llm.turnoverDeltaText, 60) || null,
    breadth: {
      up: snapshot.breadth.up,
      down: snapshot.breadth.down,
      flat: snapshot.breadth.flat,
      limitUp: snapshot.breadth.limitUp,
      limitDown: snapshot.breadth.limitDown,
      brokenLimitUp: snapshot.breadth.brokenLimitUp,
      sealRate: snapshot.breadth.sealRate,
      advanceRatio: snapshot.breadth.advanceRatio,
      upDownRatio,
    },
    sentimentHistory: history,
    sentimentHistoryNote: str(llm.sentimentHistoryNote, 300),
    strongLine: parseSide(llm.strongLine),
    weakLine: parseSide(llm.weakLine),
    longShort: {
      support: lines(longShortObj.support, 3),
      constraint: lines(longShortObj.constraint, 3),
      risk: lines(longShortObj.risk, 3),
    },
    activeSectors,
    weakSectors,
    sentimentStrength: {
      advanceRatio: snapshot.breadth.advanceRatio,
      sealRate: snapshot.breadth.sealRate,
      maxHeight: snapshot.maxLimitHeight,
      maxHeightStock: snapshot.limitUpGroups[0]?.stocks[0]?.name ?? null,
      upDownRatio,
    },
    mainInflowTop: snapshot.mainInflowTop,
    turnoverTop: snapshot.turnoverTop,
    limitUpGroups: snapshot.limitUpGroups,
    maxLimitHeight: snapshot.maxLimitHeight,
    ladderNote: str(llm.ladderNote, 300),
    tomorrowFocus: {
      indexEmotion: strArray((llm.tomorrowFocus as Record<string, unknown>)?.indexEmotion, 3),
      mainline: strArray((llm.tomorrowFocus as Record<string, unknown>)?.mainline, 3),
      position: strArray((llm.tomorrowFocus as Record<string, unknown>)?.position, 3),
    },
    messageCount,
    asOf: new Date().toISOString(),
    dataNote: DAILY_RECAP_DATA_NOTE,
    disclaimer: DAILY_RECAP_DISCLAIMER,
  };
}

// ------------------------------------------------------------------ 生成

async function persistReport(date: string, report: DailyRecapReport): Promise<void> {
  const key = dailyRecapKey(date);
  const value = JSON.stringify(report);
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value, description: `盘后复盘 ${date} 生成` },
    create: { key, value, description: `盘后复盘 ${date} 生成` },
  });
}

export async function readDailyRecap(date: string): Promise<DailyRecapReport | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key: dailyRecapKey(date) },
    select: { value: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as DailyRecapReport;
  } catch {
    return null;
  }
}

/**
 * 读取「最近一份」已生成的盘后复盘(不含 onOrBefore 之后的日期)。
 *
 * 工作台用它而不是 readDailyRecap(今天):
 * 收盘(15:00)前当天通常还没生成,此时应回退到上一份已落库的复盘,
 * 而不是让工作台在半个交易日里一直是空的。
 */
export async function readLatestDailyRecap(
  opts: { onOrBefore?: string } = {},
): Promise<{ date: string; report: DailyRecapReport } | null> {
  const onOrBefore = opts.onOrBefore ?? beijingDayLabel();
  const rows = await prisma.systemSettings.findMany({
    where: { key: { startsWith: SETTING_PREFIX } },
    orderBy: { key: "desc" },
    take: 30,
    select: { key: true, value: true },
  });
  for (const row of rows) {
    const rawDate = row.key.slice(SETTING_PREFIX.length);
    const iso = `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`;
    if (iso > onOrBefore) continue;
    try {
      const parsed = JSON.parse(row.value) as DailyRecapReport;
      if (parsed && typeof parsed === "object" && typeof parsed.title === "string") {
        return { date: parsed.date || iso, report: parsed };
      }
    } catch {
      /* 脏数据跳过,继续往更早找 */
    }
  }
  return null;
}

export async function generateDailyRecap(
  date: string = beijingDayLabel(),
  trigger = "api",
): Promise<DailyRecapReport> {
  const runId = await startReportRun({
    reportType: REPORT_TYPE,
    reportKey: dailyRecapKey(date),
    trigger,
  });

  try {
    const snapshot = await fetchMarketSnapshot(date);
    const history = await readSentimentHistory(date, 6);
    const { material, count } = await gatherTodayMaterial({
      since: tradingDayStartUtc(),
      // 之前只取 120 条、每条截到 240 字 —— 实测输入才 11k token，
      // 而模型能吃 75 万（Text-01 当初就是为大上下文选的，换模型后不能缩水）。
      // 频道讨论文本多，截太狠等于没给模型看全。
      max: 400,
      perMsgLen: 500,
    });

    const factSheet = buildMarketFactSheet(snapshot);
    const promptMessages = buildDailyRecapMessages(factSheet, material, history);

    const llm = await callLLM({
      messages: promptMessages,
      purpose: "daily_recap",
      maxTokens: 8000,
      temperature: 0.3,
      // 默认 60 秒不够：上下文放宽到 ~9 万 token 后，M3.1-Flash 实测要 108 秒。
      // 150 秒给足余量，两次尝试加起来正好落在路由的 300 秒上限内。
      timeoutMs: 150_000,
    });

    if (!llm.ok) {
      // 把真实的失败原因记进 ReportRun。之前只记 "llm_failed"，
      // 上游把模型下架了也看不出来 —— 要 SSH 上翻日志才知道是哪回事。
      await finishReportRun(runId, {
        status: "error",
        errorMessage: `llm_failed: ${llm.error ?? "unknown"}`,
      });
      throw new Error("daily_recap_llm_failed");
    }

    // 解析要容错：模型带围栏、夹说明文字、字符串里有花括号都很常见。
    // 原来"取第一个 { 到最后一个 }"切出来经常不是合法 JSON ——
    // 2026-11-05 那次就是调用成功但解析失败（llm_bad_json），当天没复盘。
    let obj = extractJsonObject(llm.content);
    let tokens = {
      inputTokens: llm.inputTokens ?? 0,
      outputTokens: llm.outputTokens ?? 0,
      cost: llm.cost ?? 0,
    };

    // 还是不行就重试一次，并追加一条更严格的指令。
    // 模型的输出外形不固定（同一份输入 11-04 成功、11-05 失败），
    // 重试一次比直接放弃划算得多。
    if (!obj) {
      logWarn("daily_recap", "json_parse_failed_retrying", {
        date,
        contentLength: llm.content.length,
        head: llm.content.slice(0, 160),
      });
      const retry = await callLLM({
        messages: [
          ...promptMessages,
          {
            role: "user" as const,
            content:
              "上一次输出不是合法 JSON。请只输出一个 JSON 对象，" +
              "第一个字符是 {、最后一个字符是 }，不要任何解释文字、不要 markdown 围栏。",
          },
        ],
        purpose: "daily_recap",
        maxTokens: 8000,
        temperature: 0.1,
        timeoutMs: 150_000,
      });
      if (!retry.ok) {
        await finishReportRun(runId, {
          status: "error",
          errorMessage: `llm_failed_on_retry: ${retry.error ?? "unknown"}`,
        });
        throw new Error("daily_recap_llm_failed");
      }
      obj = extractJsonObject(retry.content);
      tokens = {
        inputTokens: tokens.inputTokens + (retry.inputTokens ?? 0),
        outputTokens: tokens.outputTokens + (retry.outputTokens ?? 0),
        cost: tokens.cost + (retry.cost ?? 0),
      };
    }

    if (!obj) {
      await finishReportRun(runId, {
        status: "error",
        errorMessage: "llm_bad_json: retry also produced unparsable output",
      });
      throw new Error("daily_recap_bad_json");
    }

    const report = buildReport(date, snapshot, obj, count, history);
    await persistReport(date, report);
    await finishReportRun(runId, {
      status: "success",
      messageCount: count,
      ...tokens,
    });
    logInfo("daily_recap", "generated", {
      date,
      sources: snapshot.sources,
      degraded: snapshot.degraded,
      messageCount: count,
    });
    return report;
  } catch (error) {
    logError("daily_recap", "generate_failed", error, { date, trigger });
    await finishReportRun(runId, { status: "error", errorMessage: String(error) });
    throw error;
  }
}

/**
 * 取报告:优先读已落库版本;当天没有且允许生成时现生成。
 */
export async function getDailyRecap(opts: {
  date?: string;
  allowGenerate?: boolean;
} = {}): Promise<DailyRecapReport | null> {
  const date = opts.date ?? beijingDayLabel();
  const cached = await readDailyRecap(date);
  if (cached) return cached;
  if (opts.allowGenerate === false) return null;

  const allowGenerate = date === beijingDayLabel();
  if (!allowGenerate) return null;

  // 收盘前(15:00 之前)不生成盘后报告
  const bjHour = new Date(Date.now() + 8 * 3600_000).getUTCHours();
  if (bjHour < 15) return null;

  try {
    return await cachedJson(`daily-recap:gen:${date}`, CACHE_TTL_SECONDS, async () => {
      const existing = await readDailyRecap(date);
      if (existing) return existing;
      return generateDailyRecap(date, "api");
    });
  } catch (error) {
    logError("daily_recap", "get_failed", error, { date });
    return null;
  }
}
