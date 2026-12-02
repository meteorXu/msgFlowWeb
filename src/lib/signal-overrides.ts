import { prisma } from "@/lib/db";
import type { Prisma } from "@prisma/client";
import { enqueuePaperRebuild, type PaperRebuildJobRecord } from "@/lib/paper-rebuild-jobs";

/**
 * 管理员对信号分类的人工改判。
 *
 * 规则判定难免有错：
 *   - 一条被标成「盘前计划」的，其实只是闲聊
 *   - 一条明显是交易的消息，规则没抓到
 *
 * 改判结果**优先于规则** —— 页面读到的就是改判后的类别。
 * 改判只影响分类，不改原文。
 */

/**
 * 人工改判的类别。
 *
 * 2026-11-21 扩展：原来只有买卖/计划/复盘/噪音。群里实际还有几类常被手动挪走的内容：
 *   - watch      关注/自选（「加关注」「先放自选」，不是今天的成交）
 *   - position   仓位陈述（「我三成仓位」，持仓状态，不是刚下的单）
 *   - board      板级异动（首板/炸板/接力，讲的是盘面）
 *   - research   研报/纪要（一份文档）
 *   - experience 个人经验（「我一般这种情况就减一半」，可复用的经验）
 * 数据库列仍是 String，不需要迁移。
 */
export type OverrideKind =
  | "plan"
  | "review"
  | "buy"
  | "sell"
  | "watch"
  | "position"
  | "board"
  | "research"
  | "experience"
  | "noise";

export const OVERRIDE_KINDS: OverrideKind[] = [
  "plan",
  "review",
  "buy",
  "sell",
  "watch",
  "position",
  "board",
  "research",
  "experience",
  "noise",
];

/** 只有这两个才算「页面上的交易动作」。 */
export const TRADE_OVERRIDE_KINDS: OverrideKind[] = ["buy", "sell"];

export const OVERRIDE_KIND_LABELS: Record<OverrideKind, string> = {
  plan: "盘前计划",
  review: "复盘",
  buy: "买入",
  sell: "卖出",
  watch: "关注",
  position: "仓位",
  board: "板异动",
  research: "研报",
  experience: "个人经验",
  noise: "噪音",
};

export function isOverrideKind(value: unknown): value is OverrideKind {
  return typeof value === "string" && (OVERRIDE_KINDS as string[]).includes(value);
}

/** 一批消息的人工改判：messageId → 类别。 */
export type OverrideMap = Map<string, OverrideKind>;

export async function readOverrides(messageIds?: string[]): Promise<OverrideMap> {
  // 参数只是为了调用方语义清楚（"查这批消息的改判"），实际不做过滤：
  // 人工改判的条数很少（只有管理员动过的），全量读比几千个 id 的 IN 快得多。
  void messageIds;
  const rows = await prisma.signalOverride.findMany({
    select: { messageId: true, kind: true },
  });
  const map: OverrideMap = new Map();
  for (const row of rows) {
    if (isOverrideKind(row.kind)) map.set(row.messageId, row.kind);
  }
  return map;
}

/**
 * 改判表的版本戳 —— 用来挂进缓存键。
 *
 * 盘前计划 / 盘中交易的查询结果被缓存了几分钟，
 * 管理员改判之后如果键不变，页面刷新拿到的还是旧分类（看着像改判没生效）。
 * 键里带上这个戳，改判一落库键就变了，缓存自然失效。
 *
 * 改判表很小（只有管理员手工点出来的那些），全表扫一遍算指纹就行。
 */
export async function overrideVersionStamp(): Promise<string> {
  const rows = await prisma.signalOverride.findMany({
    select: { messageId: true, kind: true },
    orderBy: { messageId: "asc" },
  });
  if (rows.length === 0) return "v0";
  // FNV-1a
  let hash = 2166136261;
  for (const row of rows) {
    const text = `${row.messageId}:${row.kind}`;
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `v${rows.length}-${(hash >>> 0).toString(36)}`;
}

/** 设置一条消息的改判。管理员专用。 */
export async function setOverride(
  messageId: string,
  kind: OverrideKind,
  adminUserId: string,
): Promise<void> {
  await prisma.signalOverride.upsert({
    where: { messageId },
    update: { kind, createdBy: adminUserId },
    create: { messageId, kind, createdBy: adminUserId },
  });
}

/** 撤销一条消息的改判，回到规则判定。 */
export async function clearOverride(messageId: string): Promise<void> {
  await prisma.signalOverride.deleteMany({ where: { messageId } });
}

interface OverrideQueueTarget {
  channelId: string;
  signalContextVersion: number;
}

async function lockOverrideChannel(
  tx: Prisma.TransactionClient,
  channelId: string,
): Promise<OverrideQueueTarget> {
  const rows = await tx.$queryRaw<OverrideQueueTarget[]>`
    SELECT id AS "channelId", "signalContextVersion"
    FROM "Channel"
    WHERE id = ${channelId}
    FOR SHARE
  `;
  const channel = rows[0];
  if (!channel) throw new Error(`channel ${channelId} does not exist`);
  return channel;
}

/**
 * Persist a human decision and its derived-paper rebuild in one transaction.
 * A classifier rerun is unnecessary: SignalOverride is the top layer and the
 * paper ledger consumes it directly.
 */
export async function setOverrideAndEnqueue(
  messageId: string,
  kind: OverrideKind,
  adminUserId: string,
  channelId: string,
): Promise<PaperRebuildJobRecord> {
  return prisma.$transaction(async (tx) => {
    const channel = await lockOverrideChannel(tx, channelId);
    await tx.signalOverride.upsert({
      where: { messageId },
      update: { kind, createdBy: adminUserId },
      create: { messageId, kind, createdBy: adminUserId },
    });
    return enqueuePaperRebuild(tx, {
      channelId: channel.channelId,
      signalContextVersion: channel.signalContextVersion,
      needsClassification: false,
      reason: `manual-override:${kind}:${messageId}`,
    });
  });
}

/** Clear a human decision and queue the same full paper replay atomically. */
export async function clearOverrideAndEnqueue(
  messageId: string,
  channelId: string,
): Promise<PaperRebuildJobRecord> {
  return prisma.$transaction(async (tx) => {
    const channel = await lockOverrideChannel(tx, channelId);
    await tx.signalOverride.deleteMany({ where: { messageId } });
    return enqueuePaperRebuild(tx, {
      channelId: channel.channelId,
      signalContextVersion: channel.signalContextVersion,
      needsClassification: false,
      reason: `manual-override-cleared:${messageId}`,
    });
  });
}
