import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { appendUniqueOcrText, extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import {
  detectTradingSignals,
  SIGNAL_RULE_VERSION,
  type TradingAction,
  type TradingSignal,
} from "@/lib/trading-signal";
import { resolveClassificationReportSource } from "@/lib/signal-classification-report";
import { parseChannelClassificationRunKey } from "@/lib/signal-classification-key";
import { isSignalClassificationChannel } from "@/lib/signal-classification-scope";
export { resolveClassificationReportSource } from "@/lib/signal-classification-report";
export {
  buildChannelClassificationRunKey,
  parseChannelClassificationRunKey,
} from "@/lib/signal-classification-key";

export type ClassificationSourceTable = "Message" | "MessageHistory";
export type ClassificationOutcome = "classified" | "unresolved" | "excluded";

export interface ClassificationEvidence {
  start: number;
  end: number;
  term: string;
}

export interface ClassificationSourceRow {
  sourceTable: ClassificationSourceTable;
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  feishuMsgId: string | null;
  channelId: string;
  channelName: string | null;
  kolNickname: string | null;
  signalContextVersion: number;
  messageAt: Date;
  content: string;
  ocrTexts: readonly string[];
  context: string;
}

export interface ClassificationDecision {
  sourceTable: ClassificationSourceTable;
  sourceId: string;
  messageId: string | null;
  originalMessageId: string | null;
  feishuMsgId: string | null;
  channelId: string;
  channelName: string | null;
  messageAt: Date;
  outcome: ClassificationOutcome;
  action: TradingAction | null;
  confidence: number | null;
  matchedJson: string | null;
  evidenceJson: string | null;
  contextJson: string;
  exclusionCode: string | null;
  ruleVersion: string;
  signalContextVersion: number;
  decidedAt: Date;
}

const MAX_CONTEXT_CHARS = 4_000;

// Snapshot capture is a read-only watermark probe, but it runs in the same
// transaction that creates the immutable run boundary. Keep an explicit budget
// so a cold cache or a growing corpus cannot inherit Prisma's 5s default.
const CLASSIFICATION_PREPARE_TIMEOUT_MS = 60_000;
const CLASSIFICATION_BATCH_TIMEOUT_MS = 60_000;
const CLASSIFICATION_BATCH_MAX_WAIT_MS = 30_000;

function findEvidence(text: string, terms: readonly string[]): ClassificationEvidence[] {
  const ranges: ClassificationEvidence[] = [];
  const seen = new Set<string>();

  for (const term of terms) {
    if (!term || seen.has(term)) continue;
    seen.add(term);
    let from = 0;
    while (from <= text.length - term.length) {
      const start = text.indexOf(term, from);
      if (start < 0) break;
      ranges.push({ start, end: start + term.length, term });
      from = start + Math.max(1, term.length);
    }
  }

  return ranges
    .sort((a, b) => a.start - b.start || a.end - b.end || a.term.localeCompare(b.term))
    .slice(0, 100);
}

function compactContext(row: ClassificationSourceRow, text: string, signal: TradingSignal | null) {
  return {
    precedingText: row.context.trim().slice(-MAX_CONTEXT_CHARS) || null,
    bodyLength: text.length,
    ocrChunks: row.ocrTexts.filter((value) => value.trim()).length,
    hasStockReference: Boolean(signal),
  };
}

/**
 * Convert one immutable source row into a ledger decision. This is pure so the
 * full-corpus behavior can be tested without a database.
 */
export function classifySourceRow(
  row: ClassificationSourceRow,
  options: { ruleVersion?: string; decidedAt?: Date; signalContextVersion?: number } = {},
): ClassificationDecision {
  const ruleVersion = options.ruleVersion ?? SIGNAL_RULE_VERSION;
  const decidedAt = options.decidedAt ?? new Date();
  const signalContextVersion = options.signalContextVersion ?? row.signalContextVersion;
  const text = appendUniqueOcrText(row.content, [...row.ocrTexts]);
  const common = {
    sourceTable: row.sourceTable,
    sourceId: row.sourceId,
    messageId: row.messageId,
    originalMessageId: row.originalMessageId,
    feishuMsgId: row.feishuMsgId,
    channelId: row.channelId,
    channelName: row.channelName,
    messageAt: row.messageAt,
    ruleVersion,
    signalContextVersion,
    decidedAt,
  };

  if (!text.trim()) {
    return {
      ...common,
      outcome: "excluded",
      action: null,
      confidence: null,
      matchedJson: null,
      evidenceJson: null,
      contextJson: JSON.stringify({ precedingText: null, bodyLength: 0, ocrChunks: 0 }),
      exclusionCode: "empty_content",
    };
  }

  const signal = detectTradingSignals(text, {
    reference: row.messageAt,
    context: row.context,
    channelName: row.channelName,
    kolNickname: row.kolNickname,
  });

  return {
    ...common,
    outcome: signal ? "classified" : "unresolved",
    action: signal?.action ?? null,
    confidence: signal?.confidence ?? null,
    matchedJson: signal ? JSON.stringify(signal.matched) : null,
    evidenceJson: signal ? JSON.stringify(findEvidence(text, signal.matched)) : null,
    contextJson: JSON.stringify(compactContext(row, text, signal)),
    exclusionCode: null,
  };
}

export interface ClassificationBatchResult {
  scanned: number;
  inserted: number;
  skippedEmpty: number;
  nextCursor: string | null;
  done: boolean;
}

type DbClient = PrismaClient | Prisma.TransactionClient;

interface ChannelContextRow {
  id: string;
  signalContextVersion: number;
}

/**
 * Lock the channel identity row for the lifetime of a classification batch.
 *
 * A channel update also locks this row before incrementing the context
 * version. PostgreSQL therefore serializes the two writers: either the batch
 * sees the old version and finishes before the update, or the update wins and
 * this query rejects the stale batch before any ledger rows are written.
 */
async function lockChannelSignalContext(
  db: DbClient,
  channelId: string,
  expectedSignalContextVersion: number,
): Promise<void> {
  const rows = await db.$queryRaw<ChannelContextRow[]>`
    SELECT id, "signalContextVersion"
    FROM "Channel"
    WHERE id = ${channelId}
    FOR SHARE
  `;
  const channel = rows[0];
  if (!channel) throw new Error(`channel ${channelId} does not exist`);
  if (channel.id !== channelId) {
    throw new Error(`channel ${channelId} resolved to ${channel.id}`);
  }
  if (channel.signalContextVersion !== expectedSignalContextVersion) {
    throw new Error(
      `channel ${channelId} signal context changed; expected ${expectedSignalContextVersion}, current ${channel.signalContextVersion}`,
    );
  }
}

export interface ClassificationSnapshotBoundary {
  messageMaxId: string;
  historyMaxId: string;
  snapshotAt: Date;
}

export interface ClassificationRunRecord {
  id: string;
  runKey: string;
  ruleVersion: string;
  channelId: string | null;
  signalContextVersion: number | null;
  status: string;
  snapshotAt: Date;
  messageMaxId: string | null;
  historyMaxId: string | null;
  initialMessageCursor: string | null;
  initialHistoryCursor: string | null;
  messageCursor: string | null;
  historyCursor: string | null;
  messageDone: number;
  historyDone: number;
  messageSkipped: number;
  historySkipped: number;
  messageComplete: boolean;
  historyComplete: boolean;
  messageLedgerCount: number;
  historyLedgerCount: number;
  lastError: string | null;
  startedAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

/**
 * Capture all snapshot ownership watermarks in one PostgreSQL statement.
 * CUID maxima are used as durable keyset cursors; createdAt/archivedAt only
 * decide which rows belong to this run. Empty tables are represented by empty
 * strings so `id <= ''` is a valid, resumable no-op boundary.
 */
export async function captureSignalClassificationSnapshot(
  db: DbClient,
): Promise<ClassificationSnapshotBoundary> {
  const rows = await db.$queryRaw<Array<{
    snapshotAt: Date;
    messageMaxId: string | null;
    historyMaxId: string | null;
  }>>`
    WITH boundary AS MATERIALIZED (
      SELECT clock_timestamp() AS "snapshotAt"
    )
    SELECT boundary."snapshotAt",
           (
             -- Walk the primary key backwards and stop at the first owned row.
             -- MAX(id) cannot use the id index because the ownership filter is
             -- on a different column, so it scans every matching heap row.
             SELECT message.id
             FROM "Message" AS message, boundary
             WHERE message."createdAt" <= boundary."snapshotAt"
             ORDER BY message.id DESC
             LIMIT 1
           ) AS "messageMaxId",
           (
             SELECT history.id
             FROM "MessageHistory" AS history, boundary
             WHERE history."archivedAt" < boundary."snapshotAt"
             ORDER BY history.id DESC
             LIMIT 1
           ) AS "historyMaxId"
    FROM boundary
  `;
  const row = rows[0];
  if (!row) throw new Error("failed to capture signal classification snapshot boundary");
  return {
    snapshotAt: row.snapshotAt,
    messageMaxId: row.messageMaxId ?? "",
    historyMaxId: row.historyMaxId ?? "",
  };
}

/**
 * Create a run and its immutable boundary in one transaction, or resume an
 * existing run without recapturing. A completed run is never reopened.
 */
export async function prepareSignalClassificationRun(params: {
  runKey: string;
  ruleVersion: string;
  channelId?: string | null;
  signalContextVersion?: number | null;
  initialMessageCursor?: string | null;
  initialHistoryCursor?: string | null;
  db?: PrismaClient;
}): Promise<ClassificationRunRecord> {
  const db = params.db ?? prisma;
  const channelId = params.channelId ?? null;
  const signalContextVersion = params.signalContextVersion ?? null;
  if ((channelId == null) !== (signalContextVersion == null)) {
    throw new Error("channelId and signalContextVersion must be provided together");
  }
  const keyScope = parseChannelClassificationRunKey(params.runKey);
  if (
    keyScope
    && (
      keyScope.ruleVersion !== params.ruleVersion
      || keyScope.channelId !== channelId
      || keyScope.signalContextVersion !== signalContextVersion
    )
  ) {
    throw new Error(`classification run key ${params.runKey} does not match its channel scope`);
  }
  return db.$transaction(async (tx) => {
    // Serialize the run boundary with the same channel row lock used by each
    // batch. A rename that races this preparation must either finish first (so
    // this run is rejected) or wait until the run boundary is committed.
    if (channelId != null && signalContextVersion != null) {
      await lockChannelSignalContext(tx, channelId, signalContextVersion);
    }
    const existing = await tx.signalClassificationRun.findUnique({
      where: { runKey: params.runKey },
    });
    if (existing && existing.ruleVersion !== params.ruleVersion) {
      throw new Error(
        `classification run ${params.runKey} belongs to ${existing.ruleVersion}, not ${params.ruleVersion}`,
      );
    }
    if (existing && existing.channelId !== channelId) {
      throw new Error(
        `classification run ${params.runKey} belongs to channel ${existing.channelId ?? "<all>"}, not ${channelId ?? "<all>"}`,
      );
    }
    if (
      existing
      && existing.signalContextVersion !== signalContextVersion
    ) {
      throw new Error(
        `classification run ${params.runKey} belongs to signal context ${existing.signalContextVersion ?? "<all>"}, not ${signalContextVersion ?? "<all>"}`,
      );
    }
    if (existing?.status === "completed") return existing;
    if (existing && (existing.messageMaxId == null || existing.historyMaxId == null)) {
      throw new Error(
        `classification run ${params.runKey} has no immutable snapshot boundary; create a new run`,
      );
    }
    if (existing) {
      return tx.signalClassificationRun.update({
        where: { runKey: params.runKey },
        data: { status: "running", lastError: null },
      });
    }

    const boundary = await captureSignalClassificationSnapshot(tx);
    return tx.signalClassificationRun.create({
      data: {
        runKey: params.runKey,
        ruleVersion: params.ruleVersion,
        channelId,
        signalContextVersion,
        snapshotAt: boundary.snapshotAt,
        messageMaxId: boundary.messageMaxId,
        historyMaxId: boundary.historyMaxId,
        initialMessageCursor: params.initialMessageCursor ?? null,
        initialHistoryCursor: params.initialHistoryCursor ?? null,
        messageCursor: params.initialMessageCursor ?? null,
        historyCursor: params.initialHistoryCursor ?? null,
        status: "running",
      },
    });
  }, { timeout: CLASSIFICATION_PREPARE_TIMEOUT_MS });
}

async function assertChannelSignalContext(
  db: Pick<PrismaClient, "channel">,
  channelId: string,
  expectedSignalContextVersion: number,
): Promise<void> {
  const channel = await db.channel.findUnique({
    where: { id: channelId },
    select: { id: true, signalContextVersion: true, isActive: true, isListed: true, category: true },
  });
  if (!channel) throw new Error(`channel ${channelId} does not exist`);
  if (!isSignalClassificationChannel(channel)) {
    throw new Error(`channel ${channelId} is outside the signal classification scope`);
  }
  if (channel.signalContextVersion !== expectedSignalContextVersion) {
    throw new Error(
      `channel ${channelId} signal context changed; expected ${expectedSignalContextVersion}, current ${channel.signalContextVersion}`,
    );
  }
}

export interface ClassificationSourceIdentity {
  liveMessageId?: string | null;
  historyId?: string | null;
  originalMessageId?: string | null;
}

export interface OwnedClassificationSource {
  sourceTable: ClassificationSourceTable;
  sourceId: string;
}

export function resolveOwnedClassificationSource(
  source: ClassificationSourceIdentity,
  boundary: ClassificationSnapshotBoundary,
): OwnedClassificationSource | null {
  return resolveClassificationReportSource(source, boundary);
}

export interface SourceBatchRow {
  /** Stable identity in the source table represented by the current pass. */
  id: string;
  /** Keyset cursor for the table that supplied this row. */
  cursorId: string;
  /** The physical Message.id of a live-at-snapshot row, even if archived now. */
  messageId: string | null;
  originalMessageId: string | null;
  feishuMsgId: string;
  content: string;
  messageAt: Date;
  channelId: string;
  channelName: string | null;
  kolNickname: string | null;
  signalContextVersion: number;
  ocrTexts: string[];
}

async function loadMessageBatch(
  db: DbClient,
  cursor: string | null,
  take: number,
  boundary: ClassificationSnapshotBoundary,
  channelId: string | null,
): Promise<SourceBatchRow[]> {
  // MessageImage cascades with Message, while MessageHistory keeps its own
  // imagesJson snapshot. That means OCR must be read from each source of truth:
  // live rows join MessageImage; archived rows read the preserved archive JSON.
  // A single UNION ALL also makes PostgreSQL evaluate the OCR subquery for the
  // whole boundary before sorting. Keep the two arms separate and bounded so
  // each arm can hit its own index and only `take` rows are aggregated.
  const [liveRows, archivedRows] = await Promise.all([
    db.$queryRaw<Array<{
      id: string;
      originalMessageId: string | null;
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
             NULL::text AS "originalMessageId",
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
      WHERE message.id <= ${boundary.messageMaxId}
        AND (${channelId}::text IS NULL OR message."channelId" = ${channelId})
        AND (${cursor}::text IS NULL OR message.id > ${cursor})
        AND channel."isActive" = TRUE
        AND channel."isListed" = TRUE
        AND channel.category IS NULL
      ORDER BY message.id ASC
      LIMIT ${take}
    `,
    db.$queryRaw<Array<{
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
      WHERE history."originalMessageId" <= ${boundary.messageMaxId}
        AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
        AND channel."isActive" = TRUE
        AND channel."isListed" = TRUE
        AND channel.category IS NULL
        AND history."archivedAt" >= ${boundary.snapshotAt}
        AND (${cursor}::text IS NULL OR history.id > ${cursor})
        AND NOT EXISTS (
          SELECT 1 FROM "Message" AS current_message
          WHERE current_message.id = history."originalMessageId"
        )
      ORDER BY history.id ASC
      LIMIT ${take}
    `,
  ]);

  const rows = [...liveRows, ...archivedRows]
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
    .slice(0, take);
  return rows.map((row) => ({
    // This arm deliberately contains both live rows and rows that were live
    // at snapshot time but have since moved to MessageHistory. Either way the
    // ledger source is the logical Message id, while the history primary key
    // remains only the keyset cursor for the physical archive row.
    id: row.originalMessageId ?? row.id,
    cursorId: row.id,
    messageId: row.originalMessageId ?? row.id,
    originalMessageId: row.originalMessageId,
    feishuMsgId: row.feishuMsgId,
    content: row.content,
    messageAt: row.messageAt,
    channelId: row.channelId,
    channelName: row.channelName,
    kolNickname: row.kolNickname,
    signalContextVersion: row.signalContextVersion,
    ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
  }));
}

async function loadHistoryBatch(
  db: DbClient,
  cursor: string | null,
  take: number,
  boundary: ClassificationSnapshotBoundary,
  channelId: string | null,
): Promise<SourceBatchRow[]> {
  const rows = await db.$queryRaw<Array<{
    id: string;
    originalMessageId: string;
    feishuMsgId: string;
    content: string;
    messageCreatedAt: Date;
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
           history."messageCreatedAt",
           history."channelId",
           history."channelName",
           channel."kolNickname" AS "kolNickname",
           channel."signalContextVersion" AS "signalContextVersion",
           history."imagesJson"
    FROM "MessageHistory" AS history
    LEFT JOIN "Channel" AS channel ON channel.id = history."channelId"
    WHERE history.id <= ${boundary.historyMaxId}
      AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
      AND channel."isActive" = TRUE
      AND channel."isListed" = TRUE
      AND channel.category IS NULL
      AND (${cursor}::text IS NULL OR history.id > ${cursor})
      AND history."archivedAt" < ${boundary.snapshotAt}
      AND NOT EXISTS (
        SELECT 1 FROM "Message" AS current_message
        WHERE current_message.id = history."originalMessageId"
      )
    ORDER BY history.id ASC
    LIMIT ${take}
  `;
  return rows.map((row) => ({
    id: row.id,
    cursorId: row.id,
    messageId: null,
    originalMessageId: row.originalMessageId,
    feishuMsgId: row.feishuMsgId,
    content: row.content,
    messageAt: row.messageCreatedAt,
    channelId: row.channelId,
    channelName: row.channelName,
    kolNickname: row.kolNickname,
    signalContextVersion: row.signalContextVersion,
    ocrTexts: extractSuccessfulOcrFromJson(row.imagesJson),
  }));
}

export async function loadContextByChannel(
  db: DbClient,
  rows: SourceBatchRow[],
  boundary: ClassificationSnapshotBoundary,
): Promise<Map<string, string>> {
  if (rows.length === 0) return new Map();

  const grouped = new Map<string, SourceBatchRow[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.channelId);
    if (bucket) bucket.push(row);
    else grouped.set(row.channelId, [row]);
  }

  // Keep the channel id as a constant inside each query. A single cross-batch
  // LATERAL over target."channelId" is not pushed into the history index, so
  // PostgreSQL scans MessageHistory by createdAt for every target. One query per
  // channel bounds each statement to that channel's targets while preserving
  // the exact (messageAt, logicalMessageId) predecessor semantics.
  const contexts = new Map<string, string>();
  for (const [channelId, channelRows] of grouped) {
    // Resolve preceding rows by logical message id, never MessageHistory row id.
    const sourceIds = channelRows.map((row) => row.id);
    const logicalIds = channelRows.map((row) => row.originalMessageId ?? row.id);
    const messageTimes = channelRows.map((row) => row.messageAt.toISOString());
    const values = await db.$queryRaw<Array<{ sourceId: string; context: string }>>`
      SELECT target."sourceId",
             COALESCE(
               STRING_AGG(previous.content, E'\n' ORDER BY previous."messageAt" ASC, previous."logicalMessageId" ASC),
               ''
             ) AS context
      FROM UNNEST(${sourceIds}::text[], ${logicalIds}::text[], ${messageTimes}::timestamp(3)[])
        AS target("sourceId", "logicalMessageId", "messageAt")
      LEFT JOIN LATERAL (
        SELECT merged.content, merged."messageAt", merged."logicalMessageId"
        FROM (
          SELECT live_previous.content,
                 live_previous."messageAt",
                 live_previous."logicalMessageId"
          FROM (
            SELECT message.content,
                   message."createdAt" AS "messageAt",
                   message.id AS "logicalMessageId"
            FROM "Message" AS message
            WHERE message."channelId" = ${channelId}
              AND message.id <= ${boundary.messageMaxId}
              AND (message."createdAt", message.id)
                < (target."messageAt", target."logicalMessageId")
            ORDER BY message."createdAt" DESC, message.id DESC
            LIMIT 5
          ) AS live_previous
          UNION ALL
          SELECT history_previous.content,
                 history_previous."messageAt",
                 history_previous."logicalMessageId"
          FROM (
            SELECT history.content,
                   history."messageCreatedAt" AS "messageAt",
                   history."originalMessageId" AS "logicalMessageId"
            FROM "MessageHistory" AS history
            WHERE history."channelId" = ${channelId}
              AND (
                (
                  history."originalMessageId" <= ${boundary.messageMaxId}
                  AND history."archivedAt" >= ${boundary.snapshotAt}
                  AND NOT EXISTS (
                    SELECT 1 FROM "Message" AS current_message
                    WHERE current_message.id = history."originalMessageId"
                  )
                )
                OR (
                  history.id <= ${boundary.historyMaxId}
                  AND history."archivedAt" < ${boundary.snapshotAt}
                  AND NOT EXISTS (
                    SELECT 1 FROM "Message" AS current_message
                    WHERE current_message.id = history."originalMessageId"
                  )
                )
              )
              AND (history."messageCreatedAt", history."originalMessageId")
                < (target."messageAt", target."logicalMessageId")
            ORDER BY history."messageCreatedAt" DESC, history."originalMessageId" DESC
            LIMIT 5
          ) AS history_previous
        ) AS merged
        ORDER BY merged."messageAt" DESC, merged."logicalMessageId" DESC
        LIMIT 5
      ) AS previous ON TRUE
      GROUP BY target."sourceId"
    `;
    for (const row of values) contexts.set(row.sourceId, row.context.trim());
  }

  return contexts;
}

export async function classifySourceBatch(params: {
  sourceTable: ClassificationSourceTable;
  cursor?: string | null;
  batchSize?: number;
  ruleVersion?: string;
  channelId?: string | null;
  signalContextVersion?: number | null;
  messageMaxId?: string | null;
  historyMaxId?: string | null;
  snapshotAt?: Date | null;
  db?: DbClient;
}): Promise<ClassificationBatchResult> {
  const db = params.db ?? prisma;
  const batchSize = Math.max(1, Math.min(2_000, Math.floor(params.batchSize ?? 250)));
  const ruleVersion = params.ruleVersion ?? SIGNAL_RULE_VERSION;
  const cursor = params.cursor ?? null;
  const channelId = params.channelId ?? null;
  const expectedSignalContextVersion = params.signalContextVersion ?? null;
  if ((channelId == null) !== (expectedSignalContextVersion == null)) {
    throw new Error("channelId and signalContextVersion must be provided together");
  }
  if (params.sourceTable === "Message" && (params.messageMaxId == null || !params.snapshotAt)) {
    throw new Error("messageMaxId and snapshotAt are required for a Message classification batch");
  }
  if (
    params.sourceTable === "MessageHistory"
    && (params.messageMaxId == null || params.historyMaxId == null || !params.snapshotAt)
  ) {
    throw new Error(
      "messageMaxId, historyMaxId and snapshotAt are required for a MessageHistory classification batch",
    );
  }
  const boundary = {
    messageMaxId: params.messageMaxId!,
    historyMaxId: params.historyMaxId!,
    snapshotAt: params.snapshotAt!,
  };
  // Probe one row beyond the page. A full page is not proof of completion:
  // there may be another page, and a second empty query makes resume state
  // ambiguous when a worker stops exactly at a page boundary.
  const loaded = params.sourceTable === "Message"
    ? await loadMessageBatch(db, cursor, batchSize + 1, boundary, channelId)
    : await loadHistoryBatch(db, cursor, batchSize + 1, boundary, channelId);
  const done = loaded.length <= batchSize;
  const rows = loaded.slice(0, batchSize);
  if (rows.length === 0) {
    return { scanned: 0, inserted: 0, skippedEmpty: 0, nextCursor: cursor, done: true };
  }

  if (channelId != null && rows.some((row) => row.channelId !== channelId)) {
    throw new Error(`classification batch escaped channel scope ${channelId}`);
  }
  if (
    expectedSignalContextVersion != null
    && rows.some((row) => row.signalContextVersion !== expectedSignalContextVersion)
  ) {
    throw new Error(
      `channel ${channelId} signal context changed during classification; expected ${expectedSignalContextVersion}`,
    );
  }

  const contexts = await loadContextByChannel(db, rows, boundary);
  const decidedAt = new Date();
  const decisions = rows.map((row) => classifySourceRow({
    sourceTable: params.sourceTable,
    sourceId: row.id,
    messageId: row.messageId,
    originalMessageId: params.sourceTable === "MessageHistory" ? row.originalMessageId : null,
    feishuMsgId: row.feishuMsgId,
    channelId: row.channelId,
    channelName: row.channelName,
    kolNickname: row.kolNickname,
    signalContextVersion: expectedSignalContextVersion ?? row.signalContextVersion,
    messageAt: row.messageAt,
    content: row.content,
    ocrTexts: row.ocrTexts,
    context: contexts.get(row.id) ?? "",
  }, {
    ruleVersion,
    decidedAt,
    signalContextVersion: expectedSignalContextVersion ?? row.signalContextVersion,
  }));

  const inserted = await db.signalClassification.createMany({
    data: decisions,
    skipDuplicates: true,
  });
  const skippedEmpty = decisions.filter((decision) => decision.outcome === "excluded").length;
  return {
    scanned: rows.length,
    inserted: inserted.count,
    skippedEmpty,
    nextCursor: rows[rows.length - 1]!.cursorId,
    done,
  };
}

export interface ClassificationRunOptions {
  runKey: string;
  ruleVersion?: string;
  channelId?: string | null;
  signalContextVersion?: number | null;
  initialMessageCursor?: string | null;
  initialHistoryCursor?: string | null;
  batchSize?: number;
  maxBatches?: number;
  db?: PrismaClient;
}

function positiveInteger(value: number | undefined, fallback: number, maximum?: number): number {
  const normalized = Number.isFinite(value) ? Math.floor(value as number) : fallback;
  const positive = Math.max(1, normalized);
  return maximum == null ? positive : Math.min(maximum, positive);
}

export interface ClassificationRunResult {
  runKey: string;
  ruleVersion: string;
  channelId: string | null;
  signalContextVersion: number | null;
  snapshotAt: Date;
  messageMaxId: string | null;
  historyMaxId: string | null;
  status: string;
  messageDone: number;
  historyDone: number;
  messageSkipped: number;
  historySkipped: number;
  messageLedgerCount: number;
  historyLedgerCount: number;
  batches: number;
  completed: boolean;
}

export interface ClassificationRunState {
  messageCursor: string | null;
  historyCursor: string | null;
  messageComplete: boolean;
  historyComplete: boolean;
}

export function nextClassificationRunState(
  state: ClassificationRunState,
  batch: Pick<ClassificationBatchResult, "done" | "nextCursor">,
): ClassificationRunState {
  if (state.messageComplete) {
    return { ...state, historyCursor: batch.nextCursor, historyComplete: batch.done };
  }
  return { ...state, messageCursor: batch.nextCursor, messageComplete: batch.done };
}

/** Resume a durable two-table corpus run. Each committed batch advances its cursor. */
export async function runSignalClassification(
  options: ClassificationRunOptions,
): Promise<ClassificationRunResult> {
  const db = options.db ?? prisma;
  const ruleVersion = options.ruleVersion ?? SIGNAL_RULE_VERSION;
  const batchSize = positiveInteger(options.batchSize, 250, 2_000);
  const maxBatches = positiveInteger(options.maxBatches, Number.MAX_SAFE_INTEGER);
  const run = await prepareSignalClassificationRun({
    runKey: options.runKey,
    ruleVersion,
    channelId: options.channelId,
    signalContextVersion: options.signalContextVersion,
    initialMessageCursor: options.initialMessageCursor,
    initialHistoryCursor: options.initialHistoryCursor,
    db,
  });
  if (run.channelId != null && run.signalContextVersion != null) {
    await assertChannelSignalContext(db, run.channelId, run.signalContextVersion);
  }
  if (run.status === "completed") {
    return {
      runKey: run.runKey,
      ruleVersion: run.ruleVersion,
      channelId: run.channelId,
      signalContextVersion: run.signalContextVersion,
      snapshotAt: run.snapshotAt,
      messageMaxId: run.messageMaxId,
      historyMaxId: run.historyMaxId,
      status: run.status,
      messageDone: run.messageDone,
      historyDone: run.historyDone,
      messageSkipped: run.messageSkipped,
      historySkipped: run.historySkipped,
      messageLedgerCount: run.messageLedgerCount,
      historyLedgerCount: run.historyLedgerCount,
      batches: 0,
      completed: true,
    };
  }
  const snapshotAt = run.snapshotAt;
  const messageMaxId = run.messageMaxId!;
  const historyMaxId = run.historyMaxId!;

  let messageCursor = run.messageCursor;
  let historyCursor = run.historyCursor;
  let messageDone = run.messageDone;
  let historyDone = run.historyDone;
  let messageSkipped = run.messageSkipped;
  let historySkipped = run.historySkipped;
  let messageLedgerCount = run.messageLedgerCount;
  let historyLedgerCount = run.historyLedgerCount;
  let messageComplete = run.messageComplete;
  let historyComplete = run.historyComplete;
  let batches = 0;

  try {
    for (const sourceTable of ["Message", "MessageHistory"] as const) {
      if (sourceTable === "Message" && messageComplete) continue;
      if (sourceTable === "MessageHistory" && historyComplete) break;
      while (batches < maxBatches) {
        const current = sourceTable === "Message" ? messageCursor : historyCursor;
        // Ledger rows and their checkpoint advance in one transaction. If the
        // process dies between these writes, the batch is rolled back and can
        // be retried instead of being skipped or counted twice.
        const persisted = await db.$transaction(async (tx) => {
          if (run.channelId != null && run.signalContextVersion != null) {
            await lockChannelSignalContext(tx, run.channelId, run.signalContextVersion);
          }
          const result = await classifySourceBatch({
            sourceTable,
            cursor: current,
            batchSize,
            ruleVersion,
            channelId: run.channelId,
            signalContextVersion: run.signalContextVersion,
            messageMaxId,
            historyMaxId,
            snapshotAt,
            db: tx,
          });
          const nextMessageDone = messageDone + (sourceTable === "Message" ? result.scanned : 0);
          const nextHistoryDone = historyDone + (sourceTable === "MessageHistory" ? result.scanned : 0);
          const nextMessageSkipped = messageSkipped + (sourceTable === "Message" ? result.skippedEmpty : 0);
          const nextHistorySkipped = historySkipped + (sourceTable === "MessageHistory" ? result.skippedEmpty : 0);
          const nextMessageLedgerCount = messageLedgerCount + (sourceTable === "Message" ? result.inserted : 0);
          const nextHistoryLedgerCount = historyLedgerCount + (sourceTable === "MessageHistory" ? result.inserted : 0);
          const nextState = nextClassificationRunState(
            {
              messageCursor,
              historyCursor,
              messageComplete,
              historyComplete,
            },
            result,
          );
          const completed = nextState.messageComplete && nextState.historyComplete;
          await tx.signalClassificationRun.update({
            where: { runKey: options.runKey },
            data: {
              status: completed ? "completed" : "paused",
              messageCursor: nextState.messageCursor,
              historyCursor: nextState.historyCursor,
              messageDone: nextMessageDone,
              historyDone: nextHistoryDone,
              messageSkipped: nextMessageSkipped,
              historySkipped: nextHistorySkipped,
              messageLedgerCount: nextMessageLedgerCount,
              historyLedgerCount: nextHistoryLedgerCount,
              messageComplete: nextState.messageComplete,
              historyComplete: nextState.historyComplete,
              completedAt: completed ? new Date() : null,
            },
          });
          return {
            result,
            state: nextState,
            messageDone: nextMessageDone,
            historyDone: nextHistoryDone,
            messageSkipped: nextMessageSkipped,
            historySkipped: nextHistorySkipped,
            messageLedgerCount: nextMessageLedgerCount,
            historyLedgerCount: nextHistoryLedgerCount,
          };
        }, {
          timeout: CLASSIFICATION_BATCH_TIMEOUT_MS,
          maxWait: CLASSIFICATION_BATCH_MAX_WAIT_MS,
        });
        batches += 1;
        messageCursor = persisted.state.messageCursor;
        historyCursor = persisted.state.historyCursor;
        messageComplete = persisted.state.messageComplete;
        historyComplete = persisted.state.historyComplete;
        messageDone = persisted.messageDone;
        historyDone = persisted.historyDone;
        messageSkipped = persisted.messageSkipped;
        historySkipped = persisted.historySkipped;
        messageLedgerCount = persisted.messageLedgerCount;
        historyLedgerCount = persisted.historyLedgerCount;
        if (persisted.result.done) break;
      }
      if (batches >= maxBatches) break;
    }
  } catch (error) {
    await db.signalClassificationRun.update({
      where: { runKey: options.runKey },
      data: {
        status: "failed",
        messageCursor,
        historyCursor,
        messageDone,
        historyDone,
        messageSkipped,
        historySkipped,
        messageLedgerCount,
        historyLedgerCount,
        lastError: error instanceof Error ? error.message : String(error),
      },
    });
    throw error;
  }

  const finalRun = await db.signalClassificationRun.findUniqueOrThrow({
    where: { runKey: options.runKey },
  });
  if (finalRun.channelId != null && finalRun.signalContextVersion != null) {
    await assertChannelSignalContext(db, finalRun.channelId, finalRun.signalContextVersion);
  }
  return {
    runKey: finalRun.runKey,
    ruleVersion: finalRun.ruleVersion,
    channelId: finalRun.channelId,
    signalContextVersion: finalRun.signalContextVersion,
    snapshotAt: finalRun.snapshotAt,
    messageMaxId: finalRun.messageMaxId,
    historyMaxId: finalRun.historyMaxId,
    status: finalRun.status,
    messageDone: finalRun.messageDone,
    historyDone: finalRun.historyDone,
    messageSkipped: finalRun.messageSkipped,
    historySkipped: finalRun.historySkipped,
    messageLedgerCount: finalRun.messageLedgerCount,
    historyLedgerCount: finalRun.historyLedgerCount,
    batches,
    completed: finalRun.status === "completed",
  };
}
