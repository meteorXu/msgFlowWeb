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
 * 归档最近结束的交易日，以及即将开盘那一天的盘前计划。
 *
 * 由 cron 在每个交易日 09:00 调用。
 */
export async function archiveLatestSessions(now = new Date()): Promise<{
  planDate: string;
  intradayDate: string;
  planCount: number;
  intradayCount: number;
}> {
  const today = beijingDateLabel(now);

  // 刚结束的那一场 —— 最后一个「收盘已过」的交易日
  const lastClosed = await lastClosedSessionUtc(now);
  const intradayDate = lastClosed ?? today;

  const intraday = await getIntradaySignalsForTradingDate(intradayDate);
  await upsertArchive("intraday", intradayDate, intraday);

  // 即将开盘的那一天：上一场收盘 → 今天 09:00
  const plan = await getPlanMessagesForTradingDate(today);
  await upsertArchive("plan", today, plan);

  return {
    planDate: today,
    intradayDate,
    planCount: plan.total,
    intradayCount: intraday.totalSignals,
  };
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
