import { prisma } from "@/lib/db";
import { getIntradaySignalsForTradingDate } from "@/lib/intraday-signals";
import { getPlanMessagesForTradingDate } from "@/lib/plan-messages";
import { beijingDateLabel, planWindowForTradingDate } from "@/lib/session-window";
import { lastClosedSessionUtc } from "@/lib/trading-calendar";
import type { IntradayResult } from "@/lib/intraday-signals";
import type { PlanMessageResult } from "@/lib/plan-messages";

/**
 * 交易区间的证据归档。
 *
 * 归档时点：**每个交易日北京时间 09:00**。
 *   - 盘前计划 / 复盘：取「上一场收盘 → 09:00」这一段里标记为复盘或盘前计划的消息，
 *     归档到**即将开盘的那一天**名下（这些消息是为这一场准备的）。
 *   - 盘中交易信号：取刚结束那一场的时段信号（上一场 09:00-15:00），
 *     归档到**刚结束的那一天**名下。
 *
 * 为什么单独存一份，而不是事后按时间窗反查 Message：
 *   1. 窗口跨不跨周末、跨不跨节假日，按「上一场收盘」反查很容易算错；
 *   2. 当时命中了哪些标记词、判成了什么类别，是那一刻的结论 ——
 *      词表会变，事后重算得到的结论可能和当时不一样。
 */

export type ArchiveKind = "plan" | "intraday";

export interface ArchivedSession {
  tradingDate: string;
  kind: ArchiveKind;
  payload: string;
  createdAt: string;
}

async function upsertArchive(
  kind: ArchiveKind,
  tradingDate: string,
  payload: unknown,
): Promise<void> {
  await prisma.channelSessionArchive.upsert({
    where: { tradingDate_kind: { tradingDate, kind } },
    update: { payload: JSON.stringify(payload) },
    create: {
      tradingDate,
      kind,
      payload: JSON.stringify(payload),
    },
  });
}

/**
 * 归档「即将开盘那一天」的盘前计划。
 *
 * 窗口是「上一场收盘 → 今天 09:00」—— 收盘后到开盘前各群发的
 * 「明天怎么打算」，都属于这一场。
 *
 * 由 cron 在每个交易日 09:00 调用。
 */
export async function archivePlanSession(now = new Date()): Promise<{
  tradingDate: string;
  count: number;
}> {
  const tradingDate = beijingDateLabel(now);
  const plan = await getPlanMessagesForTradingDate(tradingDate);
  await upsertArchive("plan", tradingDate, plan);
  return { tradingDate, count: plan.total };
}

/**
 * 归档「刚结束那一场」的盘中交易。
 *
 * 由 cron 在每个交易日 15:05 调用 —— 收盘后马上落库，
 * 这样当天的盘中明细当天就能回看，不用等到第二天早上。
 */
export async function archiveIntradaySession(now = new Date()): Promise<{
  tradingDate: string;
  count: number;
}> {
  // 刚结束的那一场 —— 最后一个「收盘已过」的交易日
  const lastClosed = await lastClosedSessionUtc(now);
  const tradingDate = lastClosed ?? beijingDateLabel(now);

  const intraday = await getIntradaySignalsForTradingDate(tradingDate);
  await upsertArchive("intraday", tradingDate, intraday);
  return { tradingDate, count: intraday.totalSignals };
}

export async function readArchivedPlan(
  tradingDate: string,
): Promise<PlanMessageResult | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "plan" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as PlanMessageResult;
  } catch {
    return null;
  }
}

export async function readArchivedIntraday(
  tradingDate: string,
): Promise<IntradayResult | null> {
  const row = await prisma.channelSessionArchive.findUnique({
    where: { tradingDate_kind: { tradingDate, kind: "intraday" } },
    select: { payload: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.payload) as IntradayResult;
  } catch {
    return null;
  }
}

/**
 * 归档是**全局**落的库（所有频道一起算），所以读的时候必须按订阅过滤 ——
 * 频道内容是按订阅卖的，归档也不能把别人买的频道漏出去。
 *
 * channelIds 为 null 表示不限范围（内部用）。
 */
export function filterArchivedPlan(
  payload: PlanMessageResult,
  channelIds: string[] | null,
): PlanMessageResult {
  if (!channelIds) return payload;
  const allowed = new Set(channelIds);
  const groups = payload.groups
    .filter((group) => allowed.has(group.channelId))
    .map((group) => ({
      ...group,
      messages: group.messages.filter((message) => allowed.has(message.channelId)),
    }))
    .filter((group) => group.messages.length > 0);
  return {
    ...payload,
    groups,
    total: groups.reduce((sum, group) => sum + group.messages.length, 0),
    planCount: groups.reduce(
      (sum, group) => sum + group.messages.filter((m) => m.kind === "plan").length,
      0,
    ),
    reviewCount: groups.reduce(
      (sum, group) => sum + group.messages.filter((m) => m.kind === "review").length,
      0,
    ),
  };
}

export function filterArchivedIntraday(
  payload: IntradayResult,
  channelIds: string[] | null,
): IntradayResult {
  if (!channelIds) return payload;
  const allowed = new Set(channelIds);
  const channels = payload.channels.filter((channel) => allowed.has(channel.channelId));
  const buyCount = channels.reduce((sum, c) => sum + c.buys.length, 0);
  const sellCount = channels.reduce((sum, c) => sum + c.sells.length, 0);
  return {
    ...payload,
    channels,
    buyCount,
    sellCount,
    totalSignals: buyCount + sellCount,
  };
}

/**
 * 按订阅读某一天的归档。
 *
 * 查不到就返回 null —— **不要退回实时数据**：历史日期回看拿实时数据顶上，
 * 等于显示的是别的日期的内容，看着就像回看坏了。
 */
export async function readArchivedPlanFor(
  tradingDate: string,
  channelIds: string[] | null,
): Promise<PlanMessageResult | null> {
  const payload = await readArchivedPlan(tradingDate);
  return payload ? filterArchivedPlan(payload, channelIds) : null;
}

export async function readArchivedIntradayFor(
  tradingDate: string,
  channelIds: string[] | null,
): Promise<IntradayResult | null> {
  const payload = await readArchivedIntraday(tradingDate);
  return payload ? filterArchivedIntraday(payload, channelIds) : null;
}

/** 有归档的日期列表（倒序）。 */
export async function listArchivedDates(limit = 60): Promise<string[]> {
  const rows = await prisma.channelSessionArchive.findMany({
    orderBy: { tradingDate: "desc" },
    take: limit * 2,
    select: { tradingDate: true },
    distinct: ["tradingDate"],
  });
  return rows.map((row) => row.tradingDate);
}
