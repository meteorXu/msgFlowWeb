import { prisma } from "@/lib/db";
import type { Prisma, PrismaClient } from "@prisma/client";
import { enqueuePaperRebuild, type PaperRebuildJobRecord } from "@/lib/paper-rebuild-jobs";
import {
  OVERRIDE_KIND_LABELS,
  OVERRIDE_KINDS,
  TRADE_OVERRIDE_KINDS,
  isOverrideKind,
  resolveFinalSignalAction,
  type OverrideKind,
} from "@/lib/signal-actions";

export {
  OVERRIDE_KIND_LABELS,
  OVERRIDE_KINDS,
  TRADE_OVERRIDE_KINDS,
  isOverrideKind,
  resolveFinalSignalAction,
};
export type { OverrideKind };

/** A batch of human overrides: messageId -> kind. */
export type OverrideMap = Map<string, OverrideKind>;

export async function readOverrides(
  messageIds?: string[],
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<OverrideMap> {
  // Human overrides are rare; reading the small table is cheaper than a large IN query.
  void messageIds;
  const rows = await db.signalOverride.findMany({
    select: { messageId: true, kind: true },
  });
  const map: OverrideMap = new Map();
  for (const row of rows) {
    if (isOverrideKind(row.kind)) map.set(row.messageId, row.kind);
  }
  return map;
}

/**
 * Administration-only overrides for signal classification.
 * The override is authoritative over the classifier, affects classification only,
 * and never mutates the source message.
 */

/** Batch override lookup: messageId -> kind. */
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
  /**
   * Trusted ingest anchor of the overridden source row. The replay replays
   * from this point instead of the full 90-day window; null means the anchor
   * could not be trusted, so the job falls back to a full rebuild.
   */
  affectedFrom: Date | null = null,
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
      affectedFrom,
    });
  });
}

/** Clear a human decision and queue the same bounded replay atomically. */
export async function clearOverrideAndEnqueue(
  messageId: string,
  channelId: string,
  affectedFrom: Date | null = null,
): Promise<PaperRebuildJobRecord> {
  return prisma.$transaction(async (tx) => {
    const channel = await lockOverrideChannel(tx, channelId);
    await tx.signalOverride.deleteMany({ where: { messageId } });
    return enqueuePaperRebuild(tx, {
      channelId: channel.channelId,
      signalContextVersion: channel.signalContextVersion,
      needsClassification: false,
      reason: `manual-override-cleared:${messageId}`,
      affectedFrom,
    });
  });
}
