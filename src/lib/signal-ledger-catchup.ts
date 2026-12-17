import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  classifySourceRow,
  loadContextByChannel,
  type ClassificationSourceRow,
  type SourceBatchRow,
} from "@/lib/signal-classification";
import { extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import { enqueuePaperRebuild } from "@/lib/paper-rebuild-jobs";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";
import {
  SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
  isSignalClassificationChannel,
} from "@/lib/signal-classification-scope";
import { utcWallClockTimestamp } from "@/lib/postgres-time";

export { utcWallClockTimestamp } from "@/lib/postgres-time";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const SIGNAL_LEDGER_TASK_LEASE_MS = 5 * 60_000;
export const SIGNAL_LEDGER_TASK_RETRY_DELAY_MS = 60_000;
export const SIGNAL_LEDGER_TASK_MAX_ATTEMPTS = 5;
export const SIGNAL_LEDGER_TASK_BATCH_SIZE = 200;
export const SIGNAL_CLASSIFICATION_ENQUEUE_BATCH_SIZE = 500;

export interface EnqueueSignalClassificationInput {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  channelId: string;
  signalContextVersion: number;
  reason: string;
  ruleVersion?: string;
  availableAt?: Date;
  now?: Date;
}

export interface EnqueueSignalClassificationTaskOptions {
  now?: Date;
  batchSize?: number;
}

export interface DrainedSignalClassificationTask {
  id: string;
  channelId: string;
  sourceTable: string;
  sourceId: string;
  action: string | null;
  outcome: string;
  status: "done" | "retried" | "failed";
  error?: string;
}

export interface DrainSignalClassificationTasksResult {
  recoveredLeases: number;
  claimed: number;
  done: number;
  retried: number;
  failed: number;
  tasks: DrainedSignalClassificationTask[];
}

interface ClaimedTask {
  id: string;
  sourceTable: string;
  sourceId: string;
  channelId: string;
  ruleVersion: string;
  signalContextVersion: number;
  reason: string;
  attempts: number;
  claimToken: string;
}

/**
 * Paper state is derived only from buy/sell decisions. Reclassifying a row that
 * stays non-tradable (unresolved -> unresolved, plan -> plan, noise -> noise)
 * cannot change an order, lot, nav point or score. Any transition that touches
 * buy/sell must rebuild: a new signal appears, an old signal disappears, or the
 * direction changes. Both sides are checked because a stale buy may be the
 * reason the message is in the paper ledger at all.
 */
export function shouldEnqueuePaperRebuildForLedgerAction(
  previousAction: string | null | undefined,
  nextAction: string | null | undefined,
): boolean {
  return (
    previousAction === "buy" ||
    previousAction === "sell" ||
    nextAction === "buy" ||
    nextAction === "sell"
  );
}

function normalizeSourceTable(value: string): "Message" | "MessageHistory" {
  if (value === "Message" || value === "MessageHistory") return value;
  throw new Error(`unsupported classification source table: ${value}`);
}

function assertPositiveContext(input: EnqueueSignalClassificationInput) {
  if (!input.channelId.trim()) throw new Error("channelId is required");
  if (!input.sourceId.trim()) throw new Error("sourceId is required");
  if (!Number.isSafeInteger(input.signalContextVersion) || input.signalContextVersion < 1) {
    throw new Error("signalContextVersion must be a positive safe integer");
  }
}

function normalizeEnqueueInput(
  input: EnqueueSignalClassificationInput,
  now: Date,
): {
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  channelId: string;
  signalContextVersion: number;
  reason: string;
  ruleVersion: string;
  availableAt: Date;
} {
  assertPositiveContext(input);
  return {
    sourceTable: normalizeSourceTable(input.sourceTable),
    sourceId: input.sourceId.trim(),
    channelId: input.channelId.trim(),
    signalContextVersion: input.signalContextVersion,
    reason: input.reason.slice(0, 200),
    ruleVersion: input.ruleVersion ?? SIGNAL_RULE_VERSION,
    availableAt: input.availableAt ?? input.now ?? now,
  };
}

/**
 * Enqueue a bounded batch of dirty source rows.
 *
 * OCR propagation can touch thousands of messages at once. Doing one INSERT
 * per message makes a single image fan-out take minutes and hold a transaction
 * open. The caller is responsible for chunking; this function still enforces a
 * hard upper bound so an accidental unbounded call cannot build a huge SQL
 * statement.
 */
export async function enqueueSignalClassificationTasks(
  db: DbClient,
  inputs: readonly EnqueueSignalClassificationInput[],
  options: EnqueueSignalClassificationTaskOptions = {},
): Promise<number> {
  if (inputs.length === 0) return 0;
  const now = options.now ?? new Date();
  const batchSize = Math.max(
    1,
    Math.min(
      SIGNAL_CLASSIFICATION_ENQUEUE_BATCH_SIZE,
      Math.floor(options.batchSize ?? SIGNAL_CLASSIFICATION_ENQUEUE_BATCH_SIZE),
    ),
  );
  const leaseCutoff = new Date(now.getTime() - SIGNAL_LEDGER_TASK_LEASE_MS);
  const unique = new Map<string, ReturnType<typeof normalizeEnqueueInput>>();

  for (const input of inputs) {
    const normalized = normalizeEnqueueInput(input, now);
    const key = [
      normalized.channelId,
      normalized.sourceTable,
      normalized.sourceId,
      normalized.ruleVersion,
      normalized.signalContextVersion,
    ].join("\u0000");
    const existing = unique.get(key);
    if (!existing || normalized.availableAt < existing.availableAt) {
      unique.set(key, normalized);
    }
  }

  const values = [...unique.values()];
  let inserted = 0;
  for (let offset = 0; offset < values.length; offset += batchSize) {
    const chunk = values.slice(offset, offset + batchSize);
    const rows = Prisma.join(
      chunk.map((input) => Prisma.sql`(
        ${randomUUID()}::text,
        ${input.sourceTable}::text,
        ${input.sourceId}::text,
        ${input.channelId}::text,
        ${input.ruleVersion}::text,
        ${input.signalContextVersion}::integer,
        ${input.reason}::text,
        'pending'::text,
        0,
        ${utcWallClockTimestamp(input.availableAt)}::timestamp,
        ${utcWallClockTimestamp(now)}::timestamp,
        ${utcWallClockTimestamp(now)}::timestamp
      )`),
    );
    inserted += await db.$executeRaw(Prisma.sql`
      INSERT INTO "SignalClassificationTask" (
        "id", "sourceTable", "sourceId", "channelId", "ruleVersion",
        "signalContextVersion", "reason", "status", "attempts",
        "availableAt", "createdAt", "updatedAt"
      )
      SELECT input."id", input."sourceTable", input."sourceId", input."channelId",
             input."ruleVersion", input."signalContextVersion", input."reason",
             input."status", input."attempts", input."availableAt",
             input."createdAt", input."updatedAt"
      FROM (VALUES ${rows}) AS input(
        "id", "sourceTable", "sourceId", "channelId", "ruleVersion",
        "signalContextVersion", "reason", "status", "attempts",
        "availableAt", "createdAt", "updatedAt"
      )
      WHERE EXISTS (
        SELECT 1
        FROM "Channel" AS channel
        WHERE channel.id = input."channelId"
          AND channel."isActive" = TRUE
          AND channel."isListed" = TRUE
          AND channel.category IS NULL
      )
      ON CONFLICT (
        "channelId", "sourceTable", "sourceId", "ruleVersion", "signalContextVersion"
      ) DO UPDATE SET
        "reason" = EXCLUDED."reason",
        "status" = CASE
          WHEN "SignalClassificationTask"."status" = 'processing'
            AND "SignalClassificationTask"."claimedAt" IS NOT NULL
            AND "SignalClassificationTask"."claimedAt" > ${utcWallClockTimestamp(leaseCutoff)}::timestamp
            THEN "SignalClassificationTask"."status"
          ELSE 'pending'
        END,
        "attempts" = CASE
          WHEN "SignalClassificationTask"."status" = 'processing'
            AND "SignalClassificationTask"."claimedAt" IS NOT NULL
            AND "SignalClassificationTask"."claimedAt" > ${utcWallClockTimestamp(leaseCutoff)}::timestamp
            THEN "SignalClassificationTask"."attempts"
          ELSE 0
        END,
        "claimedAt" = CASE
          WHEN "SignalClassificationTask"."status" = 'processing'
            AND "SignalClassificationTask"."claimedAt" IS NOT NULL
            AND "SignalClassificationTask"."claimedAt" > ${utcWallClockTimestamp(leaseCutoff)}::timestamp
            THEN "SignalClassificationTask"."claimedAt"
          ELSE NULL
        END,
        "claimToken" = CASE
          WHEN "SignalClassificationTask"."status" = 'processing'
            AND "SignalClassificationTask"."claimedAt" IS NOT NULL
            AND "SignalClassificationTask"."claimedAt" > ${utcWallClockTimestamp(leaseCutoff)}::timestamp
            THEN "SignalClassificationTask"."claimToken"
          ELSE NULL
        END,
        "availableAt" = LEAST("SignalClassificationTask"."availableAt", EXCLUDED."availableAt"),
        "lastError" = NULL,
        "updatedAt" = EXCLUDED."updatedAt"
    `);
  }
  return inserted;
}

/**
 * Enqueue one dirty source row.
 *
 * Called from the ingest transaction. It must stay inside that transaction so
 * the message write and classification enqueue commit or roll back together.
 * Re-enqueueing the same row revives a done/failed task without duplicating it.
 */
export async function enqueueSignalClassificationTask(
  db: DbClient,
  input: EnqueueSignalClassificationInput,
): Promise<void> {
  await enqueueSignalClassificationTasks(db, [input], { now: input.now });
}

/** Return true when the source row exists and was queued. */
export async function enqueueSignalClassificationTaskById(
  db: DbClient,
  source: { sourceTable: "Message" | "MessageHistory"; sourceId: string },
  options: { reason: string; ruleVersion?: string; now?: Date },
): Promise<boolean> {
  const sourceTable = normalizeSourceTable(source.sourceTable);
  const row = sourceTable === "Message"
    ? await db.message.findUnique({
        where: { id: source.sourceId },
        select: { id: true, channelId: true, channel: { select: { signalContextVersion: true } } },
      })
    : await db.messageHistory.findUnique({
        where: { id: source.sourceId },
        select: { id: true, channelId: true },
      });
  if (!row) return false;
  const channel = await db.channel.findUnique({
    where: { id: row.channelId, ...SIGNAL_CLASSIFICATION_CHANNEL_WHERE },
    select: { signalContextVersion: true },
  });
  if (!channel) return false;
  await enqueueSignalClassificationTask(db, {
    sourceTable,
    sourceId: row.id,
    channelId: row.channelId,
    signalContextVersion: channel.signalContextVersion,
    reason: options.reason,
    ruleVersion: options.ruleVersion,
    now: options.now,
  });
  return true;
}

export async function recoverExpiredSignalClassificationLeases(
  db: DbClient,
  options: { now?: Date; leaseMs?: number } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const leaseCutoff = new Date(
    now.getTime() - (options.leaseMs ?? SIGNAL_LEDGER_TASK_LEASE_MS),
  );
  return db.$executeRaw(Prisma.sql`
    UPDATE "SignalClassificationTask"
    SET "status" = 'pending',
        "claimedAt" = NULL,
        "claimToken" = NULL,
        "availableAt" = ${utcWallClockTimestamp(now)}::timestamp,
        "lastError" = COALESCE("lastError", 'lease expired during classification'),
        "updatedAt" = ${utcWallClockTimestamp(now)}::timestamp
    WHERE "status" = 'processing'
      AND "claimedAt" IS NOT NULL
      AND "claimedAt" < (${utcWallClockTimestamp(leaseCutoff)}::timestamp)
  `);
}

async function claimNextTask(
  db: DbClient,
  options: { now: Date },
): Promise<ClaimedTask | null> {
  const claimToken = randomUUID();
  return (db as PrismaClient).$transaction(async (tx) => {
    const rows = await tx.$queryRaw<Array<{
      id: string;
      sourceTable: string;
      sourceId: string;
      channelId: string;
      ruleVersion: string;
      signalContextVersion: number;
      reason: string;
      attempts: number;
    }>>`
      SELECT task.id, task."sourceTable", task."sourceId", task."channelId",
             task."ruleVersion", task."signalContextVersion", task.reason,
             task.attempts
      FROM "SignalClassificationTask" AS task
      LEFT JOIN "Channel" AS channel ON channel.id = task."channelId"
      WHERE task."status" = 'pending'
        AND task."availableAt" <= (${utcWallClockTimestamp(options.now)}::timestamp)
      -- 盘中买卖是分钟级需求；盘前计划/研报/复盘可以等。同一个 worker
      -- 不做两条流水线,只把开启了买卖判断的频道排在队首,其余按原顺序
      -- 消费,避免关掉 signalsEnabled 的频道挤占实时信号。
      ORDER BY (channel."signalsEnabled" IS TRUE) DESC,
               task."availableAt" ASC, task."createdAt" ASC
      FOR UPDATE OF task SKIP LOCKED
      LIMIT 1
    `;
    const row = rows[0];
    if (!row) return null;
    await tx.signalClassificationTask.update({
      where: { id: row.id },
      data: {
        status: "processing",
        claimedAt: options.now,
        claimToken,
        attempts: { increment: 1 },
        lastError: null,
      },
    });
    return { ...row, attempts: row.attempts + 1, claimToken };
  }, { timeout: 30_000 });
}

async function loadTaskSourceRow(
  db: DbClient,
  task: ClaimedTask,
): Promise<SourceBatchRow | null> {
  if (task.sourceTable === "Message") {
    const rows = await db.$queryRaw<Array<{
      id: string;
      feishuMsgId: string;
      content: string;
      messageAt: Date;
      channelId: string;
      channelName: string | null;
      kolNickname: string | null;
      signalContextVersion: number;
      imagesJson: string | null;
    }>>`
      SELECT message.id,
             message."feishuMsgId",
             message.content,
             message."createdAt" AS "messageAt",
             message."channelId",
             channel.name AS "channelName",
             channel."kolNickname" AS "kolNickname",
             channel."signalContextVersion" AS "signalContextVersion",
             COALESCE((
               SELECT JSON_AGG(JSON_BUILD_OBJECT(
                 'ocrText', image."ocrText",
                 'ocrStatus', image."ocrStatus"
               ) ORDER BY image."createdAt", image."imageKey")
               FROM "MessageImage" AS image
               WHERE image."messageId" = message.id
                 AND image."ocrStatus" = 'success'
             ), '[]'::json)::text AS "imagesJson"
      FROM "Message" AS message
      LEFT JOIN "Channel" AS channel ON channel.id = message."channelId"
      WHERE message.id = ${task.sourceId}
        AND message."channelId" = ${task.channelId}
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      cursorId: row.id,
      messageId: row.id,
      originalMessageId: null,
      feishuMsgId: row.feishuMsgId,
      content: row.content,
      messageAt: row.messageAt,
      channelId: row.channelId,
      channelName: row.channelName,
      kolNickname: row.kolNickname,
      signalContextVersion: row.signalContextVersion,
      ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
    };
  }

  const rows = await db.$queryRaw<Array<{
    id: string;
    originalMessageId: string;
    feishuMsgId: string;
    content: string;
    messageAt: Date;
    channelId: string;
    channelName: string | null;
    kolNickname: string | null;
    signalContextVersion: number;
    imagesJson: string | null;
  }>>`
    SELECT history.id,
           history."originalMessageId",
           history."feishuMsgId",
           history.content,
           history."messageCreatedAt" AS "messageAt",
           history."channelId",
           history."channelName",
           channel."kolNickname" AS "kolNickname",
           channel."signalContextVersion" AS "signalContextVersion",
           history."imagesJson"
    FROM "MessageHistory" AS history
    LEFT JOIN "Channel" AS channel ON channel.id = history."channelId"
    WHERE history.id = ${task.sourceId}
      AND history."channelId" = ${task.channelId}
  `;
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.originalMessageId,
    cursorId: row.id,
    messageId: null,
    originalMessageId: row.originalMessageId,
    feishuMsgId: row.feishuMsgId,
    content: row.content,
    messageAt: row.messageAt,
    channelId: row.channelId,
    channelName: row.channelName,
    kolNickname: row.kolNickname,
    signalContextVersion: row.signalContextVersion,
    ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
  };
}

async function currentClassificationBoundary(
  db: DbClient,
): Promise<{ messageMaxId: string; historyMaxId: string; snapshotAt: Date }> {
  const rows = await db.$queryRaw<Array<{
    messageMaxId: string | null;
    historyMaxId: string | null;
    snapshotAt: Date;
  }>>`
    SELECT
      (SELECT message.id FROM "Message" AS message ORDER BY message.id DESC LIMIT 1) AS "messageMaxId",
      (SELECT history.id FROM "MessageHistory" AS history ORDER BY history.id DESC LIMIT 1) AS "historyMaxId",
      clock_timestamp() AS "snapshotAt"
  `;
  const row = rows[0];
  if (!row) throw new Error("failed to read classification boundary");
  return {
    messageMaxId: row.messageMaxId ?? "",
    historyMaxId: row.historyMaxId ?? "",
    snapshotAt: row.snapshotAt,
  };
}

async function upsertDecision(
  db: DbClient,
  decision: ReturnType<typeof classifySourceRow>,
): Promise<{ previousAction: string | null }> {
  const previous = await db.signalClassification.findUnique({
    where: {
      channelId_sourceTable_sourceId_ruleVersion_signalContextVersion: {
        channelId: decision.channelId,
        sourceTable: decision.sourceTable,
        sourceId: decision.sourceId,
        ruleVersion: decision.ruleVersion,
        signalContextVersion: decision.signalContextVersion,
      },
    },
    select: { action: true },
  });
  await db.signalClassification.upsert({
    where: {
      channelId_sourceTable_sourceId_ruleVersion_signalContextVersion: {
        channelId: decision.channelId,
        sourceTable: decision.sourceTable,
        sourceId: decision.sourceId,
        ruleVersion: decision.ruleVersion,
        signalContextVersion: decision.signalContextVersion,
      },
    },
    create: decision,
    update: {
      messageId: decision.messageId,
      originalMessageId: decision.originalMessageId,
      feishuMsgId: decision.feishuMsgId,
      channelName: decision.channelName,
      messageAt: decision.messageAt,
      outcome: decision.outcome,
      action: decision.action,
      confidence: decision.confidence,
      matchedJson: decision.matchedJson,
      evidenceJson: decision.evidenceJson,
      contextJson: decision.contextJson,
      exclusionCode: decision.exclusionCode,
      decidedAt: decision.decidedAt,
    },
  });
  return { previousAction: previous?.action ?? null };
}

async function classifyClaimedTask(
  db: DbClient,
  task: ClaimedTask,
  now: Date,
): Promise<DrainedSignalClassificationTask> {
  const channel = await db.channel.findUnique({
    where: { id: task.channelId },
    select: { id: true, signalContextVersion: true, isActive: true, isListed: true, category: true },
  });
  if (!channel) throw new Error(`channel ${task.channelId} does not exist`);
  if (!isSignalClassificationChannel(channel)) {
    return {
      id: task.id,
      channelId: task.channelId,
      sourceTable: task.sourceTable,
      sourceId: task.sourceId,
      action: null,
      outcome: "out_of_scope",
      status: "done",
    };
  }
  if (channel.signalContextVersion !== task.signalContextVersion) {
    return {
      id: task.id,
      channelId: task.channelId,
      sourceTable: task.sourceTable,
      sourceId: task.sourceId,
      action: null,
      outcome: "stale_context",
      status: "done",
    };
  }

  const source = await loadTaskSourceRow(db, task);
  if (!source) {
    return {
      id: task.id,
      channelId: task.channelId,
      sourceTable: task.sourceTable,
      sourceId: task.sourceId,
      action: null,
      outcome: "source_missing",
      status: "done",
    };
  }
  if (source.signalContextVersion !== task.signalContextVersion) {
    return {
      id: task.id,
      channelId: task.channelId,
      sourceTable: task.sourceTable,
      sourceId: task.sourceId,
      action: null,
      outcome: "stale_context",
      status: "done",
    };
  }

  const boundary = await currentClassificationBoundary(db);
  const contexts = await loadContextByChannel(db, [source], boundary);
  const row: ClassificationSourceRow = {
    sourceTable: normalizeSourceTable(task.sourceTable),
    sourceId: source.cursorId,
    messageId: source.messageId,
    originalMessageId: source.originalMessageId,
    feishuMsgId: source.feishuMsgId,
    channelId: source.channelId,
    channelName: source.channelName,
    kolNickname: source.kolNickname,
    signalContextVersion: task.signalContextVersion,
    messageAt: source.messageAt,
    content: source.content,
    ocrTexts: source.ocrTexts,
    context: contexts.get(source.cursorId) ?? contexts.get(source.id) ?? "",
  };
  const decision = classifySourceRow(row, {
    ruleVersion: task.ruleVersion,
    decidedAt: now,
    signalContextVersion: task.signalContextVersion,
  });
  const { previousAction } = await upsertDecision(db, decision);
  // A successful ledger write is the visibility boundary used by both the
  // analytics pages and the paper ledger. Queue the derived rebuild before the
  // task is marked done so a worker crash cannot strand a new decision.
  if (shouldEnqueuePaperRebuildForLedgerAction(previousAction, decision.action)) {
    await enqueuePaperRebuild(db, {
      channelId: task.channelId,
      signalContextVersion: task.signalContextVersion,
      needsClassification: false,
      reason: `classification:${task.ruleVersion}:${task.reason}:${task.id}`,
    }, { now });
  }
  return {
    id: task.id,
    channelId: task.channelId,
    sourceTable: task.sourceTable,
    sourceId: task.sourceId,
    action: decision.action,
    outcome: decision.outcome,
    status: "done",
  };
}

async function finishTask(
  db: DbClient,
  task: ClaimedTask,
  now: Date,
): Promise<boolean> {
  const updated = await db.signalClassificationTask.updateMany({
    where: { id: task.id, claimToken: task.claimToken, status: "processing" },
    data: { status: "done", claimedAt: null, claimToken: null, lastError: null, updatedAt: now },
  });
  return updated.count > 0;
}

async function failTask(
  db: DbClient,
  task: ClaimedTask,
  error: string,
  now: Date,
): Promise<"retried" | "failed"> {
  const terminal = task.attempts >= SIGNAL_LEDGER_TASK_MAX_ATTEMPTS;
  await db.signalClassificationTask.updateMany({
    where: { id: task.id, claimToken: task.claimToken, status: "processing" },
    data: {
      status: terminal ? "failed" : "pending",
      claimedAt: null,
      claimToken: null,
      availableAt: terminal
        ? now
        : new Date(now.getTime() + SIGNAL_LEDGER_TASK_RETRY_DELAY_MS),
      lastError: error.slice(0, 2_000),
      updatedAt: now,
    },
  });
  return terminal ? "failed" : "retried";
}

/**
 * Drain incremental dirty tasks once. This belongs in the durable cron path,
 * never a user-facing request.
 */
export async function drainSignalClassificationTasks(
  options: {
    db?: DbClient;
    limit?: number;
    now?: Date;
    leaseMs?: number;
  } = {},
): Promise<DrainSignalClassificationTasksResult> {
  const db = options.db ?? prisma;
  const now = options.now ?? new Date();
  const limit = Math.max(
    1,
    Math.min(1_000, Math.floor(options.limit ?? SIGNAL_LEDGER_TASK_BATCH_SIZE)),
  );
  const result: DrainSignalClassificationTasksResult = {
    recoveredLeases: await recoverExpiredSignalClassificationLeases(db, {
      now,
      leaseMs: options.leaseMs,
    }),
    claimed: 0,
    done: 0,
    retried: 0,
    failed: 0,
    tasks: [],
  };

  for (let index = 0; index < limit; index += 1) {
    const task = await claimNextTask(db, { now });
    if (!task) break;
    result.claimed += 1;
    try {
      const item = await classifyClaimedTask(db, task, now);
      const finished = await finishTask(db, task, now);
      if (!finished) {
        result.retried += 1;
        result.tasks.push({ ...item, status: "retried" });
        continue;
      }
      result.done += 1;
      result.tasks.push(item);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = await failTask(db, task, message, now);
      result[status] += 1;
      result.tasks.push({
        id: task.id,
        channelId: task.channelId,
        sourceTable: task.sourceTable,
        sourceId: task.sourceId,
        action: null,
        outcome: "error",
        status,
        error: message,
      });
    }
  }
  return result;
}
