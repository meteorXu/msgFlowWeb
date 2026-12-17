import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { logError, logInfo, logWarn } from "@/lib/server-log";
import { fetchMarketSnapshot, type MarketSnapshot } from "@/lib/market-data";
import {
  buildDailyRecapMessages,
  buildKolRefreshMessages,
  buildMarketFactSheet,
} from "@/lib/daily-recap-prompt";
import type {
  DailyRecapReport,
  RecapConclusion,
  RecapKolInsight,
  RecapLine,
  RecapSector,
  RecapSide,
} from "@/lib/daily-recap-types";
import { gatherTodayMaterial, tradingDayEndUtcFor, tradingDayStartUtc, tradingDayStartUtcFor } from "@/lib/today-material";
import { computeSentimentScore } from "@/lib/sentiment-score";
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
  "数据包含沪深京主要 A 股，个别停牌、退市整理及新股口径可能与不同终端略有差异；主力资金为行情服务方基于成交的统计口径，不代表真实持仓变化。竞价风向标、龙虎榜与游资席位的数据来源为同花顺金融数据。图中观点不构成任何投资建议。";

const SETTING_PREFIX = "daily_recap_";
const REPORT_TYPE = "market_recap";
const CACHE_TTL_SECONDS = 2 * 60 * 60;

export function beijingDayLabel(d: Date = new Date()): string {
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

/** 解析大V观点清单 */
function parseKolInsights(raw: unknown): RecapKolInsight[] {
  if (!Array.isArray(raw)) return [];
  const out: RecapKolInsight[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const channel = str(record.channel, 40);
    const viewpoint = str(record.viewpoint, 200);
    if (!channel || !viewpoint) continue;
    const mentionsRaw = Number(record.mentions);
    out.push({
      channel,
      viewpoint,
      tone: str(record.tone, 12) || "中性",
      mentions: Number.isFinite(mentionsRaw) && mentionsRaw > 0 ? Math.round(mentionsRaw) : 1,
    });
  }
  return out.slice(0, 10);
}

function buildReport(
  date: string,
  snapshot: MarketSnapshot,
  llm: Record<string, unknown>,
  messageCount: number,
  history: { date: string; score: number }[],
  materialCursor?: string | null,
): DailyRecapReport {
  const sentimentObj = (llm.sentiment ?? {}) as Record<string, unknown>;
  const llmScore = Number(sentimentObj.score);
  // 情绪分优先用量化口径(确定性),LLM 只负责定性描述
  //
  // 基础是市场温度(一个第三方量化口径),上面叠一层结构修正:
  // 昨天的板推出了多少(晋级率)、封板率、最高板、上涨占比。
  // 基础不变(历史系列可比),修正有上限且每一项都可解释。
  const temperature =
    snapshot.breadth.temperature !== null
      ? snapshot.breadth.temperature
      : Number.isFinite(llmScore)
        ? llmScore
        : 50;
  const limitUpStats = snapshot.limitUpStatistics;
  const sentimentScore = computeSentimentScore({
    temperature,
    advanceRatio: snapshot.breadth.advanceRatio,
    sealRate: limitUpStats?.sealRate ?? snapshot.breadth.sealRate,
    promotionRate: limitUpStats?.promotionRate ?? null,
    maxBoardHeight: limitUpStats?.maxBoardHeight ?? null,
  });
  const quantScore = sentimentScore.score;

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
      base: sentimentScore.base,
      factors: sentimentScore.factors,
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
    // 轨迹要含当日：历史只到前一天为止（readSentimentHistory 排除当日），
    // 不把当天的分数接上，就看不到"今天在近 6 天里处于什么位置"——
    // 组件里给当日加了高亮，但那一项永远命中不了。
    sentimentHistory: [...history, { date, score: quantScore }],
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
      promotionRate: limitUpStats?.promotionRate ?? null,
    },
    mainInflowTop: snapshot.mainInflowTop,
    turnoverTop: snapshot.turnoverTop,
    auctionBenchmark: snapshot.auctionBenchmark.slice(0, 20),
    dragonTiger: snapshot.dragonTiger.slice(0, 20),
    hotMoneySeats: snapshot.hotMoneySeats.slice(0, 10),
    limitUpGroups: snapshot.limitUpGroups,
    maxLimitHeight: snapshot.maxLimitHeight,
    ladderNote: str(llm.ladderNote, 300),
    tomorrowFocus: {
      indexEmotion: strArray((llm.tomorrowFocus as Record<string, unknown>)?.indexEmotion, 3),
      mainline: strArray((llm.tomorrowFocus as Record<string, unknown>)?.mainline, 3),
      position: strArray((llm.tomorrowFocus as Record<string, unknown>)?.position, 3),
    },
    kolInsights: parseKolInsights((llm as Record<string, unknown>)?.kolInsights),
    kolUpdatedAt: new Date().toISOString(),
    materialCursor: materialCursor ?? null,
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

/**
 * The date of a stored report, read out of its key.
 *
 * The keys look like `daily_recap_20261216`; anything else is not a report.
 */
export function parseDailyRecapKey(key: string): string | null {
  if (!key.startsWith(SETTING_PREFIX)) return null;
  const compact = key.slice(SETTING_PREFIX.length);
  if (!/^\d{8}$/.test(compact)) return null;
  const year = Number(compact.slice(0, 4));
  const month = Number(compact.slice(4, 6));
  const day = Number(compact.slice(6, 8));
  // A key that carries an impossible date is not a report of a day.
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
}

/**
 * The days that have a report, newest first.
 *
 * The lookback of the recap lists exactly these days: a day without a
 * report cannot be shown, so it is not offered.
 */
export async function listDailyRecapDates(limit = 90): Promise<string[]> {
  const rows = await prisma.systemSettings.findMany({
    where: { key: { startsWith: SETTING_PREFIX } },
    orderBy: { key: "desc" },
    take: Math.max(1, Math.min(limit, 365)),
    select: { key: true },
  });
  const dates = rows
    .map((row) => parseDailyRecapKey(row.key))
    .filter((date): date is string => Boolean(date));
  return Array.from(new Set(dates)).sort((a, b) => b.localeCompare(a));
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

    // 交易日守卫：行情自带的交易日期和请求日期不一致，说明当天没有交易
    // （周末、法定假期，或还没开盘）。这时生成出来的"复盘"内容其实是
    // 上一个交易日的，挂着一个假日期 —— 国庆那几天最容易出这种报告。
    if (snapshot.actualTradingDay && snapshot.actualTradingDay !== date) {
      await finishReportRun(runId, {
        status: "skipped",
        errorMessage: `not_a_trading_day: 行情日期 ${snapshot.actualTradingDay}`,
      });
      logInfo("daily_recap", "skipped_not_trading_day", {
        date,
        actualTradingDay: snapshot.actualTradingDay,
      });
      throw new Error("daily_recap_not_trading_day");
    }

    const history = await readSentimentHistory(date, 6);
    // 材料窗口跟着**要复盘的那一天**走，不是"今天"。
    // 重生成历史日期时，之前写死今天，等于把两天的讨论混进一份报告。
    const { material, count, cursor } = await gatherTodayMaterial({
      since: tradingDayStartUtcFor(date) ?? tradingDayStartUtc(),
      until: tradingDayEndUtcFor(date) ?? undefined,
      // 之前只取 120 条、每条截到 240 字 —— 实测输入才 11k token，
      // 而模型能吃 75 万（Text-01 当初就是为大上下文选的，换模型后不能缩水）。
      // 频道讨论文本多，截太狠等于没给模型看全。
      max: 400,
      perMsgLen: 500,
    });

    const factSheet = buildMarketFactSheet(snapshot);
    const promptMessages = buildDailyRecapMessages(factSheet, material, history);

    let llm = await callLLM({
      messages: promptMessages,
      purpose: "daily_recap",
      maxTokens: RECAP_MAX_OUTPUT_TOKENS,
      temperature: 0.3,
      // 超时要按「思考 + 正文」一起算：M3.1 系列强制自适应思考，
      // 思考 token 和正文共用同一份 max_tokens。2026-11-06 实测思考把
      // 8000 的预算吃到只剩 51 个字符的正文 —— 之后换 M3.1-Flash 就
      // 再没有一份报告生成成功过。按 ~75 token/s，20000 token 约 133 秒。
      timeoutMs: 240_000,
    });

    // 预算被思考吃光 → 正文写不完。换更大的预算再来一次，
    // 而不是把一份半截 JSON 存进库（那会安静地变成一份空报告）。
    if (llm.ok && isOutputTruncated(llm.outputTokens, RECAP_MAX_OUTPUT_TOKENS)) {
      logWarn("daily_recap", "output_truncated_retrying", {
        date,
        outputTokens: llm.outputTokens,
        maxTokens: RECAP_MAX_OUTPUT_TOKENS,
      });
      const bigger = await callLLM({
        messages: promptMessages,
        purpose: "daily_recap",
        maxTokens: RECAP_RETRY_MAX_OUTPUT_TOKENS,
        temperature: 0.3,
        timeoutMs: 240_000,
      });
      if (bigger.ok) llm = bigger;
    }

    if (!llm.ok) {
      // 把真实的失败原因记进 ReportRun。之前只记 "llm_failed"，
      // 上游把模型下架了也看不出来 —— 要 SSH 上翻日志才知道是哪回事。
      await finishReportRun(runId, {
        status: "error",
        errorMessage: `llm_failed: ${llm.error ?? "unknown"}`,
      });
      throw new Error("daily_recap_llm_failed");
    }

    if (isOutputTruncated(llm.outputTokens, RECAP_RETRY_MAX_OUTPUT_TOKENS)) {
      await finishReportRun(runId, {
        status: "error",
        errorMessage:
          `llm_output_truncated: outputTokens=${llm.outputTokens} ` +
          `maxTokens=${RECAP_RETRY_MAX_OUTPUT_TOKENS}（思考吃光了预算）`,
      });
      throw new Error("daily_recap_output_truncated");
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
        maxTokens: RECAP_MAX_OUTPUT_TOKENS,
        temperature: 0.1,
        timeoutMs: 240_000,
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

    const report = buildReport(date, snapshot, obj, count, history, cursor);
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

/**
 * 大V观点的增量刷新。
 *
 * 复盘里只有这一块会变：行情事实收盘后就定了，但收评到次日开盘前
 * 各群还会持续聊复盘（用户要求：交易日 9 点之前都能看到前一天的复盘，
 * 而其中关于 KOL 的观点每 3 小时更新一次）。
 *
 * 省 token 的做法在这里：**只把上次刷新之后新增的讨论发给模型**，
 * 再把已有的观点清单一起给它做合并。
 *   - 整份报告重生成一次：输入 ~9 万 token
 *   - 增量刷新一次：输入 ~2-3 万 token，输出只有那份清单
 * 而且没有新讨论就完全不调模型。
 *
 * 刷新窗口：收盘后到次日开盘前（16:00 - 09:00 北京时间）。
 * 盘中不刷新 —— 那段时间大家聊的是当天，不是昨天的复盘。
 */
/**
 * 复盘的输出预算。
 *
 * M3.1 系列是强制自适应思考的（thinking:{type:"disabled"} 会被 400 拒绝），
 * 思考 token 和正文**共用同一份 max_tokens**。
 * 2026-11-06 实测：输入 2.3 万 token 的复盘任务，模型把 8000 的预算
 * 几乎全花在思考上，正文只剩 51 个字符 —— JSON 写了一半被截断，
 * 解析出来是一份空报告（标题退化、0 条结论、0 条观点），而且**不报错**。
 * 所以预算必须给思考留出余量，而且要能识别截断。
 */
export const RECAP_MAX_OUTPUT_TOKENS = 20000;
export const RECAP_RETRY_MAX_OUTPUT_TOKENS = 48000;
/** 大V观点刷新的输出预算（同样要给思考留余量）。 */
export const KOL_REFRESH_MAX_OUTPUT_TOKENS = 8000;

/**
 * 判断输出是否被 max_tokens 截断。
 *
 * LLMSuccess 没有暴露 stop_reason，但输出 token 数顶到上限就意味着截断 ——
 * 这个判断比解析失败更早，能区分「模型写得不好」和「预算不够」。
 */
export function isOutputTruncated(
  outputTokens: number | undefined,
  maxTokens: number,
): boolean {
  return typeof outputTokens === "number" && outputTokens >= maxTokens - 16;
}

/**
 * 判断一份复盘是不是残缺的。
 *
 * 提示词要求 conclusions 恰好 3 条 —— 一条都没有就说明这份报告是坏的：
 * 生成时输出被截断、或者 JSON 解析失败后落了一份默认值。
 * 这种报告看起来像成功的（标题、页脚都在），但内容是空的，比没有更糟。
 */
export function isDegenerateRecap(report: DailyRecapReport | null): boolean {
  if (!report) return false;
  // 只看结论数 —— 提示词要求 conclusions 恰好 3 条，0 条就说明叙事这一段
  // 是坏的。之前还要求「观点数也是 0」，结果大V观点刷新先跑完、把观点填上，
  // 叙事坏掉就被掩盖了（2026-11-06 那份就是这样：10 条观点 + 0 条结论）。
  const conclusions = Array.isArray(report.conclusions) ? report.conclusions.length : 0;
  return conclusions === 0;
}

export const RECAP_KOL_REFRESH_WINDOW_START_HOUR = 16;
export const RECAP_KOL_REFRESH_WINDOW_END_HOUR = 9;

function beijingHour(now: Date = new Date()): number {
  return new Date(now.getTime() + 8 * 3600_000).getUTCHours();
}

/** 当前是否处在"收盘后、次日开盘前"的刷新窗口内 */
export function inKolRefreshWindow(now: Date = new Date()): boolean {
  const hour = beijingHour(now);
  return hour >= RECAP_KOL_REFRESH_WINDOW_START_HOUR || hour < RECAP_KOL_REFRESH_WINDOW_END_HOUR;
}

/** 刷新间隔（分钟）。可在 SystemSettings 里用 recap_kol_refresh_minutes 调整。 */
export const DEFAULT_KOL_REFRESH_INTERVAL_MINUTES = 180;

async function readKolRefreshIntervalMinutes(): Promise<number> {
  try {
    const row = await prisma.systemSettings.findUnique({
      where: { key: "recap_kol_refresh_minutes" },
      select: { value: true },
    });
    const parsed = Number(row?.value);
    if (Number.isSafeInteger(parsed) && parsed >= 30) return parsed;
  } catch {
    // 读不到就用默认值
  }
  return DEFAULT_KOL_REFRESH_INTERVAL_MINUTES;
}

export async function refreshDailyRecapKol(
  opts: { now?: Date; force?: boolean } = {},
): Promise<{ refreshed: boolean; reason: string; insights?: number }> {
  const now = opts.now ?? new Date();

  if (!opts.force && !inKolRefreshWindow(now)) {
    return { refreshed: false, reason: "outside_window" };
  }

  const latest = await readLatestDailyRecap();
  if (!latest) return { refreshed: false, reason: "no_report" };

  const report = latest.report;

  // 「不算高频」的硬保证：距上次刷新不足间隔就跳过。
  // cron 是每 3 小时一次，这条是给手动触发和 cron 重试兜底的 ——
  // 不管谁来调，最低间隔都不会被突破。
  const intervalMinutes = await readKolRefreshIntervalMinutes();
  if (!opts.force && report.kolRefreshedAt) {
    const ageMinutes = (now.getTime() - new Date(report.kolRefreshedAt).getTime()) / 60_000;
    if (Number.isFinite(ageMinutes) && ageMinutes < intervalMinutes) {
      return { refreshed: false, reason: "too_soon", insights: report.kolInsights?.length ?? 0 };
    }
  }

  // 上次刷新后没有新讨论 —— 连模型都不用调。
  const since = report.materialCursor
    ? new Date(new Date(report.materialCursor).getTime() + 1000)
    : new Date(now.getTime() - 3 * 3600_000);
  const { material, count, cursor } = await gatherTodayMaterial({
    since,
    max: 200,
    perMsgLen: 400,
  });

  if (count === 0) {
    // 只更新"上次更新于"的时间戳，报告内容不动。
    const updated = {
      ...report,
      kolUpdatedAt: new Date().toISOString(),
      kolRefreshedAt: new Date().toISOString(),
    };
    await persistReport(report.date, updated);
    return { refreshed: false, reason: "no_new_material", insights: report.kolInsights?.length ?? 0 };
  }

  const llm = await callLLM({
    messages: buildKolRefreshMessages({
      date: report.date,
      existing: report.kolInsights ?? [],
      material,
    }),
    purpose: "daily_recap_kol_refresh",
    maxTokens: KOL_REFRESH_MAX_OUTPUT_TOKENS,
    temperature: 0.3,
    // 刷新的材料很少，但思考照样要预算 —— 同样按「思考 + 正文」留余量。
    timeoutMs: 120_000,
  });

  if (!llm.ok) {
    logError("daily_recap", "kol_refresh_failed", llm.error, { date: report.date });
    return { refreshed: false, reason: `llm_failed: ${llm.error ?? "unknown"}` };
  }

  if (isOutputTruncated(llm.outputTokens, KOL_REFRESH_MAX_OUTPUT_TOKENS)) {
    logError("daily_recap", "kol_refresh_output_truncated", null, {
      date: report.date,
      outputTokens: llm.outputTokens,
      maxTokens: KOL_REFRESH_MAX_OUTPUT_TOKENS,
    });
    return { refreshed: false, reason: "output_truncated" };
  }

  const obj = extractJsonObject(llm.content);
  const insights = parseKolInsights((obj as Record<string, unknown> | null)?.kolInsights);
  if (insights.length === 0) {
    return { refreshed: false, reason: "bad_json", insights: report.kolInsights?.length ?? 0 };
  }

  const updated: DailyRecapReport = {
    ...report,
    kolInsights: insights,
    kolUpdatedAt: new Date().toISOString(),
    kolRefreshedAt: new Date().toISOString(),
    materialCursor: cursor ?? report.materialCursor ?? null,
  };
  await persistReport(report.date, updated);

  logInfo("daily_recap", "kol_refreshed", {
    date: report.date,
    newMessages: count,
    insights: insights.length,
  });
  return { refreshed: true, reason: "ok", insights: insights.length };
}
