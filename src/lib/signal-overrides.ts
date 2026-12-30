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

/**
 * One confirmed ambiguous target.
 *
 * The stored record is self-contained: offsets, the hint token, and the
 * parser-derived action/ratios. The replay validates the offsets against the
 * live text instead of trusting them, so a message edit cannot silently move
 * a confirmed choice onto a different stock.
 */
export interface StoredOverrideTarget {
  start: number;
  end: number;
  hintText: string;
  code: string;
  name: string;
  action: "buy" | "sell";
  quantityRatio?: number;
  atOpen?: boolean;
  limitPercentAbovePrevClose?: number;
  targetNotionalRatio?: number;
}

export interface StoredOverrideTargets {
  sourceHash: string;
  targets: StoredOverrideTarget[];
}

/** Parse and validate persisted targets; null for absent/corrupt JSON. */
export function parseStoredOverrideTargets(
  json: string | null | undefined,
): StoredOverrideTargets | null {
  if (!json) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const record = value as { sourceHash?: unknown; targets?: unknown };
  if (typeof record.sourceHash !== "string" || !Array.isArray(record.targets)) return null;
  const targets: StoredOverrideTarget[] = [];
  for (const raw of record.targets) {
    if (!raw || typeof raw !== "object") return null;
    const target = raw as Record<string, unknown>;
    if (
      typeof target.start !== "number" ||
      typeof target.end !== "number" ||
      typeof target.hintText !== "string" ||
      typeof target.code !== "string" ||
      typeof target.name !== "string" ||
      (target.action !== "buy" && target.action !== "sell")
    ) {
      return null;
    }
    targets.push({
      start: target.start,
      end: target.end,
      hintText: target.hintText,
      code: target.code,
      name: target.name,
      action: target.action,
      ...(typeof target.quantityRatio === "number" ? { quantityRatio: target.quantityRatio } : {}),
      ...(target.atOpen === true ? { atOpen: true } : {}),
      ...(typeof target.limitPercentAbovePrevClose === "number"
        ? { limitPercentAbovePrevClose: target.limitPercentAbovePrevClose }
        : {}),
      ...(typeof target.targetNotionalRatio === "number"
        ? { targetNotionalRatio: target.targetNotionalRatio }
        : {}),
    });
  }
  return { sourceHash: record.sourceHash, targets };
}

/** Serialize targets for SignalOverride.targetsJson. */
export function serializeStoredOverrideTargets(
  value: StoredOverrideTargets | null,
): string | null {
  if (!value) return null;
  return JSON.stringify({ sourceHash: value.sourceHash, targets: value.targets });
}

/** Every target record, keyed by canonical message id. */
export type OverrideTargetMap = Map<string, StoredOverrideTargets>;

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

/** Read the persisted ambiguous-target selections for the given messages. */
export async function readOverrideTargets(
  messageIds: readonly string[],
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<OverrideTargetMap> {
  const map: OverrideTargetMap = new Map();
  const ids = [...new Set(messageIds.filter((id) => id.length > 0))];
  if (ids.length === 0) return map;
  const rows = await db.signalOverride.findMany({
    where: { messageId: { in: ids }, targetsJson: { not: null } },
    select: { messageId: true, targetsJson: true },
  });
  for (const row of rows) {
    const parsed = parseStoredOverrideTargets(row.targetsJson);
    if (parsed) map.set(row.messageId, parsed);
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
    // targetsJson participates in the stamp: re-confirming an ambiguous target
    // without changing the kind still invalidates every cached read.
    select: { messageId: true, kind: true, targetsJson: true },
    orderBy: { messageId: "asc" },
  });
  if (rows.length === 0) return "v0";
  // FNV-1a
  let hash = 2166136261;
  for (const row of rows) {
    const text = `${row.messageId}:${row.kind}:${row.targetsJson ?? ""}`;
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
  targetsJson: string | null = null,
): Promise<void> {
  await prisma.signalOverride.upsert({
    where: { messageId },
    update: { kind, createdBy: adminUserId, targetsJson },
    create: { messageId, kind, createdBy: adminUserId, targetsJson },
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
  /** Persisted ambiguous-target selection; null clears any previous choice. */
  targetsJson: string | null = null,
): Promise<PaperRebuildJobRecord> {
  return prisma.$transaction(async (tx) => {
    const channel = await lockOverrideChannel(tx, channelId);
    await tx.signalOverride.upsert({
      where: { messageId },
      update: { kind, createdBy: adminUserId, targetsJson },
      create: { messageId, kind, createdBy: adminUserId, targetsJson },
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
