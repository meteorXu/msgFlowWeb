import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

export interface ClassificationReportScope {
  ruleVersion: string;
  channelId: string | null;
  signalContextVersion: number | null;
  messageMaxId: string;
  historyMaxId: string;
  snapshotAt: Date;
}

export interface ClassificationReportParams {
  ruleVersion: string;
  channelId?: string | null;
  signalContextVersion?: number | null;
  messageMaxId?: string | null;
  historyMaxId?: string | null;
  snapshotAt?: Date | null;
  runKey?: string;
  db?: PrismaClient;
}

/**
 * Resolve one immutable report scope. A persisted run owns its rule/channel/
 * context version; callers may repeat those values for confirmation, but may
 * never replace them with a channel's current context during an audit.
 */
export async function resolveClassificationReportScope(
  params: ClassificationReportParams,
): Promise<ClassificationReportScope> {
  const db = params.db ?? prisma;
  let run: {
    ruleVersion: string;
    channelId: string | null;
    signalContextVersion: number | null;
    messageMaxId: string | null;
    historyMaxId: string | null;
    snapshotAt: Date;
  } | null = null;

  if (params.runKey) {
    run = await db.signalClassificationRun.findUniqueOrThrow({
      where: { runKey: params.runKey },
      select: {
        ruleVersion: true,
        channelId: true,
        signalContextVersion: true,
        messageMaxId: true,
        historyMaxId: true,
        snapshotAt: true,
      },
    });
    if (run.ruleVersion !== params.ruleVersion) {
      throw new Error(
        `classification run ${params.runKey} belongs to rule ${run.ruleVersion}, not ${params.ruleVersion}`,
      );
    }
    if (params.channelId !== undefined && (params.channelId ?? null) !== run.channelId) {
      throw new Error(
        `classification run ${params.runKey} belongs to channel ${run.channelId ?? "<all>"}, not ${params.channelId ?? "<all>"}`,
      );
    }
    if (
      params.signalContextVersion !== undefined
      && (params.signalContextVersion ?? null) !== run.signalContextVersion
    ) {
      throw new Error(
        `classification run ${params.runKey} belongs to signal context ${run.signalContextVersion ?? "<all>"}, not ${params.signalContextVersion ?? "<all>"}`,
      );
    }
    if (
      (params.messageMaxId !== undefined && params.messageMaxId !== run.messageMaxId)
      || (params.historyMaxId !== undefined && params.historyMaxId !== run.historyMaxId)
      || (params.snapshotAt !== undefined && params.snapshotAt?.getTime() !== run.snapshotAt.getTime())
    ) {
      throw new Error(`classification run ${params.runKey} boundary does not match the report parameters`);
    }
  }

  const channelId = run?.channelId ?? params.channelId ?? null;
  const signalContextVersion = run?.signalContextVersion ?? params.signalContextVersion ?? null;
  if ((channelId == null) !== (signalContextVersion == null)) {
    throw new Error("channelId and signalContextVersion must be provided together");
  }

  const messageMaxId = run?.messageMaxId ?? params.messageMaxId;
  const historyMaxId = run?.historyMaxId ?? params.historyMaxId;
  const snapshotAt = run?.snapshotAt ?? params.snapshotAt;
  if (!messageMaxId || !historyMaxId || !snapshotAt) {
    throw new Error(
      "messageMaxId, historyMaxId and snapshotAt are required for classification reporting",
    );
  }

  return {
    ruleVersion: params.ruleVersion,
    channelId,
    signalContextVersion,
    messageMaxId,
    historyMaxId,
    snapshotAt,
  };
}

export interface ClassificationSourceCount {
  sourceTable: "Message" | "MessageHistory";
  sourceRows: number;
  nonEmptyRows: number;
  emptyRows: number;
}

export interface ClassificationSourceCandidate {
  liveMessageId?: string | null;
  historyId?: string | null;
  originalMessageId?: string | null;
  archivedAt?: Date | null;
  /** Whether the logical Message row exists at report-read time. */
  currentMessageExists?: boolean;
}

/**
 * Resolve the report source set with the same logical ownership as the
 * classifier. A message present at snapshot time stays a Message source if
 * archiving removes it before its batch is processed.
 */
export function resolveClassificationReportSource(
  source: ClassificationSourceCandidate,
  boundary: { messageMaxId: string; historyMaxId: string; snapshotAt: Date },
): { sourceTable: "Message" | "MessageHistory"; sourceId: string } | null {
  if (source.liveMessageId && source.liveMessageId <= boundary.messageMaxId) {
    return { sourceTable: "Message", sourceId: source.liveMessageId };
  }
  if (!source.historyId || !source.originalMessageId || !source.archivedAt) return null;

  // If both tables contain the logical message, its live row is the one
  // source of truth. Reporting the archive copy separately would double-count
  // one message in coverage and reconciliation.
  if (source.currentMessageExists) return null;

  // A row archived after the snapshot was live when ownership was captured.
  if (
    source.originalMessageId <= boundary.messageMaxId
    && source.archivedAt.getTime() >= boundary.snapshotAt.getTime()
  ) {
    return { sourceTable: "Message", sourceId: source.originalMessageId };
  }

  // A row archived before the snapshot is history regardless of logical id.
  if (
    source.archivedAt.getTime() < boundary.snapshotAt.getTime()
    && source.historyId <= boundary.historyMaxId
  ) {
    return { sourceTable: "MessageHistory", sourceId: source.historyId };
  }
  return null;
}

export interface ClassificationReconciliation {
  ruleVersion: string;
  channelId: string | null;
  signalContextVersion: number | null;
  sources: ClassificationSourceCount[];
  totalSourceRows: number;
  totalNonEmptyRows: number;
  totalEmptyRows: number;
  accountedRows: number;
  classified: number;
  unresolved: number;
  excludedEmpty: number;
  missingRows: number;
  extraRows: number;
  balanced: boolean;
}

function dayKey(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Count source coverage independently from the ledger so the completion
 * proof is not derived by trusting the classification rows themselves.
 */
export async function reconcileSignalClassifications(
  params: ClassificationReportParams,
): Promise<ClassificationReconciliation> {
  const db = params.db ?? prisma;
  const scope = await resolveClassificationReportScope(params);
  const { messageMaxId, historyMaxId, snapshotAt, channelId, signalContextVersion } = scope;
  // Build the source-set SQL as a fragment. `db.$queryRaw(...)` returns a
  // promise; nesting that promise inside another `$queryRaw` template binds it
  // as a single `$1` parameter and PostgreSQL rejects it (42601). `Prisma.sql`
  // splices the fragment into the surrounding statement as SQL instead.
  const ownedSources = Prisma.sql`
    SELECT 'Message'::text AS "sourceTable",
           message.id AS "sourceId",
           message."channelId",
           message."createdAt" AS "messageAt",
           message.content
    FROM "Message" AS message
    JOIN "Channel" AS message_channel ON message_channel.id = message."channelId"
    WHERE message.id <= ${messageMaxId}
      AND (${channelId}::text IS NULL OR message."channelId" = ${channelId})
      AND message_channel."isActive" = TRUE
      AND message_channel."isListed" = TRUE
      AND message_channel.category IS NULL
    UNION ALL
    -- A row can be live at snapshot time, then archived before the runner
    -- reaches it. The classifier still owns the logical Message identity in
    -- that case, so the report source set must resolve it the same way.
    SELECT 'Message'::text AS "sourceTable",
           history."originalMessageId" AS "sourceId",
           history."channelId",
           history."messageCreatedAt" AS "messageAt",
           history.content
    FROM "MessageHistory" AS history
    WHERE history."originalMessageId" <= ${messageMaxId}
      AND history."archivedAt" >= ${snapshotAt}
      AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
      AND NOT EXISTS (
        SELECT 1 FROM "Message" AS current_message
        WHERE current_message.id = history."originalMessageId"
      )
    UNION ALL
    SELECT 'MessageHistory'::text AS "sourceTable",
           history.id AS "sourceId",
           history."channelId",
           history."messageCreatedAt" AS "messageAt",
           history.content
    FROM "MessageHistory" AS history
    JOIN "Channel" AS history_channel ON history_channel.id = history."channelId"
    WHERE history.id <= ${historyMaxId}
      AND history."archivedAt" < ${snapshotAt}
      AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
      AND history_channel."isActive" = TRUE
      AND history_channel."isListed" = TRUE
      AND history_channel.category IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM "Message" AS current_message
        WHERE current_message.id = history."originalMessageId"
      )
  `;
  const [sourceGroups, ledgerGroups] = await Promise.all([
    db.$queryRaw<Array<{ sourceTable: string; sourceRows: bigint; nonEmptyRows: bigint; emptyRows: bigint }>>`
      WITH owned_source AS (${ownedSources})
      SELECT "sourceTable",
             COUNT(*)::bigint AS "sourceRows",
             COUNT(*) FILTER (WHERE LENGTH(BTRIM(content)) > 0)::bigint AS "nonEmptyRows",
             COUNT(*) FILTER (WHERE LENGTH(BTRIM(content)) = 0)::bigint AS "emptyRows"
      FROM owned_source
      GROUP BY "sourceTable"
    `,
    db.$queryRaw<Array<{ outcome: string; count: bigint }>>`
      WITH owned_source AS (${ownedSources})
      SELECT ledger.outcome, COUNT(*)::bigint AS count
      FROM owned_source AS source
      JOIN "SignalClassification" AS ledger
        ON ledger."sourceTable" = source."sourceTable"
       AND ledger."sourceId" = source."sourceId"
       AND ledger."channelId" = source."channelId"
       AND ledger."ruleVersion" = ${params.ruleVersion}
       AND (${signalContextVersion}::int IS NULL
            OR ledger."signalContextVersion" = ${signalContextVersion})
      GROUP BY ledger.outcome
    `,
  ]);

  const sources = sourceGroups.map((row) => ({
    sourceTable: row.sourceTable as ClassificationSourceCount["sourceTable"],
    sourceRows: Number(row.sourceRows),
    nonEmptyRows: Number(row.nonEmptyRows),
    emptyRows: Number(row.emptyRows),
  }));
  const totalSourceRows = sources.reduce((sum, row) => sum + row.sourceRows, 0);
  const totalNonEmptyRows = sources.reduce((sum, row) => sum + row.nonEmptyRows, 0);
  const totalEmptyRows = sources.reduce((sum, row) => sum + row.emptyRows, 0);
  const countFor = (outcome: string) => Number(ledgerGroups.find((row) => row.outcome === outcome)?.count ?? 0);
  const classified = countFor("classified");
  const unresolved = countFor("unresolved");
  const excludedEmpty = countFor("excluded");
  const accountedRows = classified + unresolved + excludedEmpty;
  // OCR-only rows can be classified even when the raw body is empty, so the
  // independent balance check must compare every source row to every ledger row.
  const missingRows = Math.max(0, totalSourceRows - accountedRows);
  const extraRows = Math.max(0, accountedRows - totalSourceRows);

  return {
    ruleVersion: params.ruleVersion,
    channelId,
    signalContextVersion,
    sources,
    totalSourceRows,
    totalNonEmptyRows,
    totalEmptyRows,
    accountedRows,
    classified,
    unresolved,
    excludedEmpty,
    missingRows,
    extraRows,
    balanced: missingRows === 0 && extraRows === 0 && accountedRows === totalSourceRows,
  };
}

export interface ChannelClassificationCoverage {
  channelId: string;
  channelName: string | null;
  month: string;
  sourceRows: number;
  classified: number;
  unresolved: number;
  excluded: number;
}

export interface LegacyClassificationCount {
  channelId: string;
  month: string;
  count: number;
}

export interface LegacyClassificationBalance {
  ruleVersion: string;
  sourceRows: number;
  accountedRows: number;
  missingRows: number;
  extraRows: number;
  balanced: boolean;
}

/** Small pure balancing primitive used to prove the full-source reconciliation invariant. */
export function buildLegacySignalClassificationCounts(
  ruleVersion: string,
  source: readonly LegacyClassificationCount[],
  ledger: readonly LegacyClassificationCount[],
): LegacyClassificationBalance {
  const sourceRows = source.reduce((sum, row) => sum + row.count, 0);
  const accountedRows = ledger.reduce((sum, row) => sum + row.count, 0);
  return {
    ruleVersion,
    sourceRows,
    accountedRows,
    missingRows: Math.max(0, sourceRows - accountedRows),
    extraRows: Math.max(0, accountedRows - sourceRows),
    balanced: sourceRows === accountedRows,
  };
}

export async function buildChannelMonthCoverage(
  params: ClassificationReportParams,
): Promise<ChannelClassificationCoverage[]> {
  const db = params.db ?? prisma;
  const scope = await resolveClassificationReportScope(params);
  const { messageMaxId, historyMaxId, snapshotAt, channelId, signalContextVersion } = scope;
  const rows = await db.$queryRaw<Array<{
    channelId: string;
    channelName: string | null;
    month: Date;
    sourceRows: bigint;
    classified: bigint;
    unresolved: bigint;
    excluded: bigint;
  }>>`
    WITH source AS (
      SELECT 'Message'::text AS "sourceTable",
             message.id AS "sourceId",
             message."channelId",
             message."createdAt" AS "messageAt"
      FROM "Message" AS message
      WHERE message.id <= ${messageMaxId}
        AND (${channelId}::text IS NULL OR message."channelId" = ${channelId})
      UNION ALL
      -- Keep coverage aligned with the classifier's logical ownership: a
      -- live-at-snapshot message archived during the run remains a Message
      -- source and must not disappear from this report.
      SELECT 'Message'::text AS "sourceTable",
             history."originalMessageId" AS "sourceId",
             history."channelId",
             history."messageCreatedAt" AS "messageAt"
      FROM "MessageHistory" AS history
      WHERE history."originalMessageId" <= ${messageMaxId}
        AND history."archivedAt" >= ${snapshotAt}
        AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
        AND NOT EXISTS (
          SELECT 1 FROM "Message" AS current_message
          WHERE current_message.id = history."originalMessageId"
        )
      UNION ALL
      SELECT 'MessageHistory'::text AS "sourceTable",
             history.id AS "sourceId",
             history."channelId",
             history."messageCreatedAt" AS "messageAt"
      FROM "MessageHistory" AS history
      WHERE history.id <= ${historyMaxId}
        AND history."archivedAt" < ${snapshotAt}
        AND (${channelId}::text IS NULL OR history."channelId" = ${channelId})
        AND NOT EXISTS (
          SELECT 1 FROM "Message" AS current_message
          WHERE current_message.id = history."originalMessageId"
        )
    ), ledger AS (
      SELECT source."channelId", source."messageAt", ledger."outcome"
      FROM source
      JOIN "SignalClassification" AS ledger
        ON ledger."sourceTable" = source."sourceTable"
       AND ledger."sourceId" = source."sourceId"
       AND ledger."channelId" = source."channelId"
       AND ledger."ruleVersion" = ${params.ruleVersion}
       AND ledger."signalContextVersion" = ${signalContextVersion}
    ), source_counts AS (
      SELECT "channelId", DATE_TRUNC('month', "messageAt") AS "month", COUNT(*)::bigint AS "sourceRows"
      FROM source
      GROUP BY 1, 2
    ), ledger_counts AS (
      SELECT "channelId", DATE_TRUNC('month', "messageAt") AS "month",
             COUNT(*) FILTER (WHERE "outcome" = 'classified')::bigint AS "classified",
             COUNT(*) FILTER (WHERE "outcome" = 'unresolved')::bigint AS "unresolved",
             COUNT(*) FILTER (WHERE "outcome" = 'excluded')::bigint AS "excluded"
      FROM ledger
      GROUP BY 1, 2
    ), counts AS (
      SELECT COALESCE(s."channelId", l."channelId") AS "channelId",
             COALESCE(s."month", l."month") AS "month",
             COALESCE(s."sourceRows", 0)::bigint AS "sourceRows",
             COALESCE(l."classified", 0)::bigint AS "classified",
             COALESCE(l."unresolved", 0)::bigint AS "unresolved",
             COALESCE(l."excluded", 0)::bigint AS "excluded"
      FROM source_counts s
      FULL OUTER JOIN ledger_counts l
        ON l."channelId" = s."channelId" AND l."month" = s."month"
    )
    SELECT c."channelId",
           MAX(ch.name) AS "channelName",
           c."month",
           c."sourceRows",
           c."classified",
           c."unresolved",
           c."excluded"
    FROM counts c
    LEFT JOIN "Channel" ch ON ch.id = c."channelId"
    GROUP BY c."channelId", c."month", c."sourceRows", c."classified", c."unresolved", c."excluded"
    ORDER BY c."month" DESC, c."channelId" ASC
  `;
  return rows.map((row) => ({
    channelId: row.channelId,
    channelName: row.channelName,
    month: dayKey(row.month),
    sourceRows: Number(row.sourceRows),
    classified: Number(row.classified),
    unresolved: Number(row.unresolved),
    excluded: Number(row.excluded),
  }));
}

export async function buildSignalClassificationReport(params: ClassificationReportParams) {
  const [reconciliation, coverage] = await Promise.all([
    reconcileSignalClassifications(params),
    buildChannelMonthCoverage(params),
  ]);
  return { reconciliation, coverage };
}
