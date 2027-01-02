import { Prisma, type PrismaClient } from '@prisma/client';
import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";
import { extractSuccessfulOcrFromJson } from "@/lib/text-normalize";
import { utcWallClockTimestamp } from "@/lib/postgres-time";
import { SIGNAL_RULE_VERSION, type TradingAction } from "@/lib/trading-signal";

type DbClient = PrismaClient | Prisma.TransactionClient;

export type LedgerAction = Extract<TradingAction, "buy" | "sell" | "plan" | "review">;

export interface ReadySignalLedgerVersion {
  ruleVersion: string;
  activeChannelCount: number;
  completedChannelCount: number;
  /** True when the current rule version has a completed run for this scope. */
  current: boolean;
  /** True when at least one completed run exists and is safe to read. */
  ready: boolean;
}

export interface SignalLedgerRow {
  id: string;
  sourceTable: "Message" | "MessageHistory";
  sourceId: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  /** #157 发言人门禁参考：频道的 KOL 昵称（没有配置时为 null）。 */
  channelKolNickname: string | null;
  content: string;
  images: string | null;
  /** Successful OCR text for this row: MessageImage for live rows, imagesJson for archives. */
  ocrTexts: string[];
  messageAt: Date;
  action: LedgerAction;
  confidence: number | null;
  matched: string[];
  signalContextVersion: number;
  ruleVersion: string;
}

export interface SignalLedgerReadResult {
  version: ReadySignalLedgerVersion;
  rows: SignalLedgerRow[];
  /** True only when every classification channel has a completed run for this rule version. */
  complete: boolean;
  activeChannelCount: number;
  completedChannelCount: number;
  /** True when the caller requested and received a window coverage snapshot. */
  coverageChecked: boolean;
  /** Window-level completeness: every in-scope source has a current ledger decision. */
  sourceCount: number | null;
  classifiedCount: number | null;
  pendingTaskCount: number | null;
  failedTaskCount: number | null;
}

/** A ledger read slower than this is worth a log line. */
export const LEDGER_SLOW_READ_MS = 200;

export interface SignalLedgerReadOptions {
  start: Date;
  end: Date;
  channelIds: string[] | null;
  actions: readonly LedgerAction[];
  db?: DbClient;
  /** Reuse a version resolved for the same request/cache identity. */
  readyVersion?: ReadySignalLedgerVersion;
  /**
   * Archive writes need window-level proof that every source has a decision and
   * no task is pending/failed. Page reads deliberately skip this expensive
   * aggregate.
   */
  includeCoverage?: boolean;
}

export interface ReadyVersionCandidate {
  ruleVersion: string;
  completedChannels: number;
}

export interface SignalContextVersionRow {
  channelId: string;
  signalContextVersion: number;
}

/**
 * One message's durable decision, as the channel feed needs it.
 *
 * The feed renders a badge for nine categories, not only buy/sell, so this is
 * deliberately TradingAction rather than the narrower LedgerAction.
 */
export interface MessageSignalDecision {
  action: TradingAction;
  matched: string[];
  confidence: number | null;
}

function parseStringArray(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

/**
 * Pick the version a page may read. Pure so the "new version backfill is still
 * running" transition can be tested without a database.
 *
 * Rules, in order:
 *   1. No active channels -> not ready (nothing to classify).
 *   2. Current version covers every active channel -> current, ready.
 *   3. Otherwise the newest older version that covers every active channel.
 *   4. Otherwise not ready; never serve a partially backfilled version.
 */
export function selectReadySignalLedgerVersion(
  candidates: readonly ReadyVersionCandidate[],
  activeChannels: number,
  currentRuleVersion: string = SIGNAL_RULE_VERSION,
): { ruleVersion: string; current: boolean; ready: boolean; completedChannelCount: number } {
  if (activeChannels <= 0) {
    return {
      ruleVersion: currentRuleVersion,
      current: false,
      ready: false,
      completedChannelCount: 0,
    };
  }

  const current = candidates.find((row) => row.ruleVersion === currentRuleVersion);
  if (current && current.completedChannels >= activeChannels) {
    return {
      ruleVersion: currentRuleVersion,
      current: true,
      ready: true,
      completedChannelCount: current.completedChannels,
    };
  }

  // `candidates` arrives already ordered newest-first by the SQL query. Taking
  // the first older entry that is fully complete avoids serving a version that
  // was itself only partially backfilled.
  const fallback = candidates.find(
    (row) => row.ruleVersion !== currentRuleVersion && row.completedChannels >= activeChannels,
  );
  if (fallback) {
    return {
      ruleVersion: fallback.ruleVersion,
      current: false,
      ready: true,
      completedChannelCount: fallback.completedChannels,
    };
  }

  return {
    ruleVersion: currentRuleVersion,
    current: false,
    ready: false,
    completedChannelCount: current ? current.completedChannels : 0,
  };
}

/** A ready version is complete when it covers the full classification scope. */
export function isSignalLedgerVersionComplete(version: ReadySignalLedgerVersion): boolean {
  return (
    version.ready &&
    version.activeChannelCount > 0 &&
    version.completedChannelCount >= version.activeChannelCount
  );
}

/**
 * Resolve the newest completed rule version that can safely serve this scope.
 *
 * A new rule version must never blank the page before its backfill completes.
 * We therefore prefer the current version when every active channel has a
 * completed run, otherwise fall back to the newest version that did complete.
 * The fallback is explicitly reported in `version.current=false`; callers can
 * surface watermark lag without falling back to request-time classification.
 */
/**
 * The newest version that is complete for every active channel.
 *
 * The live window prefers the current version, but a version that has been
 * backfilled for the whole corpus is the safety net for the windows the
 * current version does not cover yet: a rule version that is still being
 * backfilled has no rows for today, and serving nothing is worse than
 * serving the previous verdict.
 */
export async function resolveCompleteSignalLedgerVersion(
  db: PrismaClient | Prisma.TransactionClient = prisma,
): Promise<ReadySignalLedgerVersion | null> {
  const activeRows = await db.$queryRaw<Array<{ activeChannels: bigint }>>`
    SELECT COUNT(*)::bigint AS "activeChannels"
    FROM "Channel"
    WHERE "isActive" = TRUE
      AND "isListed" = TRUE
      AND category IS NULL
  `;
  const rows = await db.$queryRaw<Array<{
    ruleVersion: string;
    completedChannels: bigint;
  }>>`
    WITH active_channel AS (
      SELECT id, "signalContextVersion"
      FROM "Channel"
      WHERE "isActive" = TRUE
        AND "isListed" = TRUE
        AND category IS NULL
    ), completed AS (
      SELECT run."ruleVersion",
             COUNT(DISTINCT run."channelId")::bigint AS "completedChannels"
      FROM "SignalClassificationRun" AS run
      JOIN active_channel AS channel ON channel.id = run."channelId"
      WHERE run.status = 'completed'
        AND run."signalContextVersion" = channel."signalContextVersion"
      GROUP BY run."ruleVersion"
    ), full_run AS (
      SELECT run."ruleVersion",
             (SELECT COUNT(*)::bigint FROM active_channel) AS "completedChannels"
      FROM "SignalClassificationRun" AS run
      WHERE run.status = 'completed'
        AND run."channelId" IS NULL
    ), versions AS (
      SELECT completed."ruleVersion", completed."completedChannels" FROM completed
      UNION ALL
      SELECT full_run."ruleVersion", full_run."completedChannels" FROM full_run
    )
    SELECT versions."ruleVersion",
           MAX(versions."completedChannels")::bigint AS "completedChannels"
    FROM versions
    GROUP BY versions."ruleVersion"
    ORDER BY versions."ruleVersion" DESC
  `;
  const activeChannels = Number(activeRows[0]?.activeChannels ?? 0);
  const candidates = rows.map((row) => ({
    ruleVersion: row.ruleVersion,
    completedChannels: Number(row.completedChannels),
  }));
  const complete = candidates.find(
    (row) => row.ruleVersion !== SIGNAL_RULE_VERSION && row.completedChannels >= activeChannels,
  );
  if (!complete) return null;
  return {
    ruleVersion: complete.ruleVersion,
    current: false,
    ready: true,
    activeChannelCount: activeChannels,
    completedChannelCount: complete.completedChannels,
  };
}

export async function resolveReadySignalLedgerVersion(
  db: DbClient = prisma,
): Promise<ReadySignalLedgerVersion> {
  // Keep this denominator independent from the completed-run CTE. During a
  // first install or a rule-version backfill the CTE is empty, and deriving
  // the active count from it would hide the real "not ready" state.
  //
  // The denominator is the *classification* scope (active + listed + category
  // NULL), not the trading scope. Readiness has to cover every channel that
  // gets ledger rows, because the plan/review labels of a channel with
  // signalsEnabled = false are still served from this ledger. The trading
  // switch is applied at the action level in `readSignalLedger`.
  const activeRows = await db.$queryRaw<Array<{ activeChannels: bigint }>>`
    SELECT COUNT(*)::bigint AS "activeChannels"
    FROM "Channel"
    WHERE "isActive" = TRUE
      AND "isListed" = TRUE
      AND category IS NULL
  `;
  const rows = await db.$queryRaw<Array<{
    ruleVersion: string;
    completedChannels: bigint;
  }>>`
    WITH active_channel AS (
      SELECT id, "signalContextVersion"
      FROM "Channel"
      WHERE "isActive" = TRUE
        AND "isListed" = TRUE
        AND category IS NULL
    ), completed AS (
      SELECT run."ruleVersion",
             COUNT(DISTINCT run."channelId")::bigint AS "completedChannels"
      FROM "SignalClassificationRun" AS run
      JOIN active_channel AS channel ON channel.id = run."channelId"
      WHERE run.status = 'completed'
        AND run."signalContextVersion" = channel."signalContextVersion"
      GROUP BY run."ruleVersion"
    ), full_run AS (
      -- A run without a channel classified the whole corpus, and the batch
      -- loader applies the same scope filters (isActive, isListed, category is
      -- null), so it covered exactly the active channels. Counting only the
      -- runs that carry a channel id made a finished full run look like a
      -- version that was never classified, and the pages kept reading the
      -- old version.
      SELECT run."ruleVersion",
             (SELECT COUNT(*)::bigint FROM active_channel) AS "completedChannels"
      FROM "SignalClassificationRun" AS run
      WHERE run.status = 'completed'
        AND run."channelId" IS NULL
    )
    SELECT versions."ruleVersion",
           MAX(versions."completedChannels")::bigint AS "completedChannels"
    FROM (
      SELECT completed."ruleVersion", completed."completedChannels" FROM completed
      UNION ALL
      SELECT full_run."ruleVersion", full_run."completedChannels" FROM full_run
    ) AS versions
    GROUP BY versions."ruleVersion"
    ORDER BY (versions."ruleVersion" = ${SIGNAL_RULE_VERSION}) DESC,
             versions."ruleVersion" DESC
  `;
  const activeChannels = Number(activeRows[0]?.activeChannels ?? 0);
  const selected = selectReadySignalLedgerVersion(
    rows.map((row) => ({
      ruleVersion: row.ruleVersion,
      completedChannels: Number(row.completedChannels),
    })),
    activeChannels,
  );
  return {
    ruleVersion: selected.ruleVersion,
    current: selected.current,
    ready: selected.ready,
    activeChannelCount: activeChannels,
    completedChannelCount: selected.completedChannelCount,
  };
}

/**
 * Maximum decision watermark inside a window. Used only as a cache identity:
 * a newly decided row (incremental backfill or OCR reclassify) must invalidate
 * the shared ledger cache even when the rule and context versions are unchanged.
 */
export async function resolveSignalLedgerWatermark(
  options: { start: Date; end: Date; channelIds: string[] | null; db?: DbClient },
): Promise<{ decidedAtMax: Date | null }> {
  const db = options.db ?? prisma;
  if (options.channelIds?.length === 0) return { decidedAtMax: null };
  const start = utcWallClockTimestamp(options.start);
  const end = utcWallClockTimestamp(options.end);
  const scope = options.channelIds
    ? Prisma.sql`AND "channelId" IN (${Prisma.join(options.channelIds)})`
    : Prisma.empty;
  const rows = await db.$queryRaw<Array<{ decidedAtMax: Date | null }>>`
    SELECT MAX("decidedAt") AS "decidedAtMax"
    FROM "SignalClassification"
    WHERE "messageAt" >= ${start}::timestamp
      AND "messageAt" <= ${end}::timestamp
      ${scope}
  `;
  return { decidedAtMax: rows[0]?.decidedAtMax ?? null };
}

/**
 * Context versions for the channels that appear in a request scope. A channel
 * rename or description edit bumps this value and therefore changes every
 * decision produced for that channel, so it belongs in the shared cache key.
 */
export async function resolveSignalContextVersions(
  channelIds: string[] | null,
  db: DbClient = prisma,
): Promise<SignalContextVersionRow[]> {
  if (channelIds?.length === 0) return [];
  const rows = await db.channel.findMany({
    where: channelIds ? { id: { in: channelIds } } : {},
    select: { id: true, signalContextVersion: true },
  });
  return rows
    .map((row) => ({ channelId: row.id, signalContextVersion: row.signalContextVersion }))
    .sort((a, b) => a.channelId.localeCompare(b.channelId));
}

/**
 * Batched decision lookup for one page of channel-feed messages.
 *
 * /intraday reads the durable ledger; /zhibojian used to re-run the detector
 * per request. Two independent classifiers on the same message is the direct
 * cause of the two pages disagreeing, so the feed must read the same rows.
 *
 * Rows are keyed by (ruleVersion, signalContextVersion) exactly like the
 * ledger unique key. A message with no row (ingest not yet drained, or a
 * channel edited since classification) is absent; the caller degrades.
 */
export async function readMessageSignalDecisions(
  options: {
    messageIds: readonly string[];
    channelId: string;
    version: Pick<ReadySignalLedgerVersion, "ruleVersion" | "ready">;
    db?: DbClient;
  },
): Promise<Map<string, MessageSignalDecision>> {
  const decisions = new Map<string, MessageSignalDecision>();
  if (options.messageIds.length === 0 || !options.version.ready) return decisions;
  const db = options.db ?? prisma;
  const rows = await db.$queryRaw<Array<{
    sourceId: string;
    action: TradingAction;
    confidence: number | null;
    matchedJson: string | null;
  }>>`
    SELECT ledger."sourceId",
           ledger.action,
           ledger.confidence,
           ledger."matchedJson"
    FROM "SignalClassification" AS ledger
    JOIN "Channel" AS channel ON channel.id = ledger."channelId"
    WHERE ledger."channelId" = ${options.channelId}
      AND channel."isActive" = TRUE
      AND channel."isListed" = TRUE
      AND channel.category IS NULL
      AND (ledger.action NOT IN ('buy', 'sell') OR channel."signalsEnabled" = TRUE)
      AND ledger."sourceTable" = 'Message'
      AND ledger."sourceId" IN (${Prisma.join(options.messageIds)})
      AND ledger."ruleVersion" = ${options.version.ruleVersion}
      AND ledger."signalContextVersion" = channel."signalContextVersion"
`;
  for (const row of rows) {
    decisions.set(row.sourceId, {
      action: row.action,
      matched: parseStringArray(row.matchedJson),
      confidence: row.confidence,
    });
  }
  return decisions;
}

/**
 * Read durable signal decisions for a time window.
 *
 * The ledger is keyed by channel identity/context, not by user. Subscription
 * filtering is applied before this read, so the returned set can be cached and
 * shared by all users with the same visible channel scope.
 */
export async function readSignalLedger(
  options: SignalLedgerReadOptions,
): Promise<SignalLedgerReadResult> {
  const readStartedAt = Date.now();
  const db = options.db ?? prisma;
  const version = options.readyVersion ?? await resolveReadySignalLedgerVersion(db);
  const complete = isSignalLedgerVersionComplete(version);
  if (!version.ready || options.channelIds?.length === 0) {
    return {
      version,
      rows: [],
      complete: false,
      activeChannelCount: version.activeChannelCount,
      completedChannelCount: version.completedChannelCount,
      coverageChecked: false,
      sourceCount: null,
      classifiedCount: null,
      pendingTaskCount: null,
      failedTaskCount: null,
    };
  }

  const scope = options.channelIds
    ? Prisma.sql`AND ledger."channelId" IN (${Prisma.join(options.channelIds)})`
    : Prisma.empty;
  const channelScope = options.channelIds
    ? Prisma.sql`AND source."channelId" IN (${Prisma.join(options.channelIds)})`
    : Prisma.empty;
  const taskScope = options.channelIds
    ? Prisma.sql`AND task."channelId" IN (${Prisma.join(options.channelIds)})`
    : Prisma.empty;
  const actions = Prisma.join(options.actions.map((action) => Prisma.sql`${action}`));
  // A channel with signalsEnabled = false keeps its plan/review/research ledger
  // rows but must never surface a buy/sell verdict: the operator turned trading
  // off for it, not classification. The filter is row-level because one query
  // serves both kinds of action (`/intraday` asks for all four).
  const requestsTrades = options.actions.some(
    (action) => action === "buy" || action === "sell",
  );
  const tradingGate = requestsTrades
    ? Prisma.sql`AND (ledger.action NOT IN ('buy', 'sell') OR channel."signalsEnabled" = TRUE)`
    : Prisma.empty;
  const start = utcWallClockTimestamp(options.start);
  const end = utcWallClockTimestamp(options.end);
  const rows = await db.$queryRaw<Array<{
    id: string;
    originalMessageId: string | null;
    sourceTable: string;
    sourceId: string;
    channelId: string;
    channelName: string;
    channelIcon: string | null;
    channelKolNickname: string | null;
    content: string;
    images: string | null;
    ocrTextsJson: string;
    messageAt: Date;
    action: string;
    confidence: number | null;
    matchedJson: string | null;
    signalContextVersion: number;
    ruleVersion: string;
  }>>`
    SELECT ledger.id,
           ledger."originalMessageId",
           ledger."sourceTable",
           ledger."sourceId",
           ledger."channelId",
           COALESCE(message_channel.name, history."channelName", ledger."channelName", '') AS "channelName",
           COALESCE(message_channel.icon, history."channelIcon", channel.icon) AS "channelIcon",
           COALESCE(message_channel."kolNickname", channel."kolNickname") AS "channelKolNickname",
           COALESCE(message.content, history.content, '') AS content,
           COALESCE(message.images, history."imagesJson") AS images,
           COALESCE((
             SELECT JSON_AGG(image."ocrText" ORDER BY image."createdAt", image."imageKey")
             FROM "MessageImage" AS image
             WHERE image."messageId" = message.id
               AND image."ocrStatus" = 'success'
               AND image."ocrText" IS NOT NULL
               AND image."ocrText" <> ''
           ), '[]'::json)::text AS "ocrTextsJson",
           COALESCE(message."createdAt", history."messageCreatedAt", ledger."messageAt") AS "messageAt",
           ledger.action,
           ledger.confidence,
           ledger."matchedJson",
           ledger."signalContextVersion",
           ledger."ruleVersion"
    FROM "SignalClassification" AS ledger
    LEFT JOIN "Message" AS message
      ON ledger."sourceTable" = 'Message'
     AND message.id = ledger."sourceId"
    LEFT JOIN "Channel" AS message_channel ON message_channel.id = message."channelId"
    LEFT JOIN "MessageHistory" AS history
      ON ledger."sourceTable" = 'MessageHistory'
     AND history.id = ledger."sourceId"
    LEFT JOIN "Channel" AS channel ON channel.id = ledger."channelId"
    WHERE ledger."ruleVersion" = ${version.ruleVersion}
      AND channel."isActive" = TRUE
      AND channel."isListed" = TRUE
      AND channel.category IS NULL
      AND ledger."signalContextVersion" = channel."signalContextVersion"
      AND ledger.action IN (${actions})
      AND ledger."messageAt" >= ${start}::timestamp
      AND ledger."messageAt" <= ${end}::timestamp
      ${tradingGate}
      ${scope}
    ORDER BY ledger."messageAt" ASC, ledger.id ASC
  `;

  type WindowCoverage = {
    sourceCount: bigint;
    classifiedCount: bigint;
    pendingTaskCount: bigint;
    failedTaskCount: bigint;
  };
  let windowCoverage: WindowCoverage | null = null;
  if (options.includeCoverage) {
    const [coverage] = await db.$queryRaw<WindowCoverage[]>`
    SELECT COUNT(*)::bigint AS "sourceCount",
           (COUNT(message_ledger.id) + COUNT(history_ledger.id))::bigint AS "classifiedCount",
           (
             SELECT COUNT(*)::bigint
             FROM "SignalClassificationTask" AS task
             WHERE task."ruleVersion" = ${version.ruleVersion}
               AND task.status IN ('pending', 'processing')
               ${taskScope}
               AND (
                 (task."sourceTable" = 'Message' AND EXISTS (
                   SELECT 1 FROM "Message" AS source
                   WHERE source.id = task."sourceId"
                     AND source."createdAt" >= ${start}::timestamp
                     AND source."createdAt" <= ${end}::timestamp
                     AND source."channelId" <> ''
                     AND EXISTS (
                       SELECT 1 FROM "Channel" AS channel
                       WHERE channel.id = source."channelId"
                         AND channel."isActive" = TRUE
                         AND channel."isListed" = TRUE
                         AND channel.category IS NULL
                         AND task."signalContextVersion" = channel."signalContextVersion"
                     )
                     ${channelScope}
                 )
                 OR (task."sourceTable" = 'MessageHistory' AND EXISTS (
                   SELECT 1 FROM "MessageHistory" AS source
                   WHERE source.id = task."sourceId"
                     AND source."messageCreatedAt" >= ${start}::timestamp
                     AND source."messageCreatedAt" <= ${end}::timestamp
                     AND EXISTS (
                       SELECT 1 FROM "Channel" AS channel
                       WHERE channel.id = source."channelId"
                         AND channel."isActive" = TRUE
                         AND channel."isListed" = TRUE
                         AND channel.category IS NULL
                         AND task."signalContextVersion" = channel."signalContextVersion"
                     )
                 )))
               )
           )::bigint AS "pendingTaskCount",
           (
             SELECT COUNT(*)::bigint
             FROM "SignalClassificationTask" AS task
             WHERE task."ruleVersion" = ${version.ruleVersion}
               AND task.status = 'failed'
               ${taskScope}
               AND (
                 (task."sourceTable" = 'Message' AND EXISTS (
                   SELECT 1 FROM "Message" AS source
                   WHERE source.id = task."sourceId"
                     AND source."createdAt" >= ${start}::timestamp
                     AND source."createdAt" <= ${end}::timestamp
                     AND EXISTS (
                       SELECT 1 FROM "Channel" AS channel
                       WHERE channel.id = source."channelId"
                         AND channel."isActive" = TRUE
                         AND channel."isListed" = TRUE
                         AND channel.category IS NULL
                         AND task."signalContextVersion" = channel."signalContextVersion"
                     )
                 )
                 OR (task."sourceTable" = 'MessageHistory' AND EXISTS (
                   SELECT 1 FROM "MessageHistory" AS source
                   WHERE source.id = task."sourceId"
                     AND source."messageCreatedAt" >= ${start}::timestamp
                     AND source."messageCreatedAt" <= ${end}::timestamp
                     AND EXISTS (
                       SELECT 1 FROM "Channel" AS channel
                       WHERE channel.id = source."channelId"
                         AND channel."isActive" = TRUE
                         AND channel."isListed" = TRUE
                         AND channel.category IS NULL
                         AND task."signalContextVersion" = channel."signalContextVersion"
                     )
                 )))
               )
           )::bigint AS "failedTaskCount"
    FROM (
      SELECT message.id AS "messageId", NULL::text AS "historyId", message."channelId", message."createdAt" AS "messageAt"
      FROM "Message" AS source
      JOIN "Message" AS message ON message.id = source.id
      JOIN "Channel" AS channel ON channel.id = message."channelId"
      WHERE message."createdAt" >= ${start}::timestamp
        AND message."createdAt" <= ${end}::timestamp
        AND channel."isActive" = TRUE
        AND channel."isListed" = TRUE
        AND channel.category IS NULL
        ${channelScope}
      UNION ALL
      SELECT NULL::text AS "messageId", history.id AS "historyId", history."channelId", history."messageCreatedAt" AS "messageAt"
      FROM "MessageHistory" AS history
      JOIN "Channel" AS channel ON channel.id = history."channelId"
      WHERE history."messageCreatedAt" >= ${start}::timestamp
        AND history."messageCreatedAt" <= ${end}::timestamp
        AND channel."isActive" = TRUE
        AND channel."isListed" = TRUE
        AND channel.category IS NULL
        ${channelScope}
        AND NOT EXISTS (
          SELECT 1 FROM "Message" AS current_message
          WHERE current_message.id = history."originalMessageId"
        )
    ) AS source
    -- One join per source table instead of one join with an OR. The OR forced
    -- PostgreSQL to fetch every candidate ledger row from the heap (the
    -- MessageHistory branch matches on originalMessageId, which the
    -- (channelId, sourceTable, sourceId) index cannot serve), which turned a
    -- 2k-row window into 20 seconds of random reads. Splitting the join keeps
    -- both branches on the unique ledger index, so the lookup becomes an
    -- index-only scan.
    LEFT JOIN "SignalClassification" AS message_ledger
      ON message_ledger."sourceTable" = 'Message'
     AND message_ledger."sourceId" = source."messageId"
     AND message_ledger."channelId" = source."channelId"
     AND message_ledger."ruleVersion" = ${version.ruleVersion}
     AND message_ledger."signalContextVersion" = (
       SELECT channel."signalContextVersion" FROM "Channel" AS channel WHERE channel.id = source."channelId"
     )
    LEFT JOIN "SignalClassification" AS history_ledger
      ON history_ledger."sourceTable" = 'MessageHistory'
     AND history_ledger."sourceId" = source."historyId"
     AND history_ledger."channelId" = source."channelId"
     AND history_ledger."ruleVersion" = ${version.ruleVersion}
     AND history_ledger."signalContextVersion" = (
       SELECT channel."signalContextVersion" FROM "Channel" AS channel WHERE channel.id = source."channelId"
     )
    `;
    windowCoverage = coverage ?? null;
  }

  // The read path is the hot path of every page, so its cost has to be
  // visible: how long it took, how many rows it read and how many sources it
  // still misses. A slow read is the reason a page feels slow.
  const readMs = Date.now() - readStartedAt;
  {
    logInfo("signal_ledger", "ledger_read", {
      readMs,
      rows: rows.length,
      ruleVersion: version.ruleVersion,
      complete,
      sourceCount: windowCoverage ? Number(windowCoverage.sourceCount) : null,
      classifiedCount: windowCoverage ? Number(windowCoverage.classifiedCount) : null,
      pendingTaskCount: windowCoverage ? Number(windowCoverage.pendingTaskCount) : null,
      failedTaskCount: windowCoverage ? Number(windowCoverage.failedTaskCount) : null,
    });
  }

  // The current version is served for the live window, but a version that is
  // still being backfilled has no rows for today: the fallback version then
  // serves the window instead of nothing at all. The completeness gate stays
  // for the archives, which read a finished session.
  if (rows.length === 0 && version.current && !options.readyVersion) {
    const fallback = await resolveCompleteSignalLedgerVersion(db);
    if (fallback && fallback.ruleVersion !== version.ruleVersion) {
      return readSignalLedger({ ...options, readyVersion: fallback });
    }
  }

  const deduped = new Map<string, SignalLedgerRow>();
  for (const row of rows) {
    const id = row.originalMessageId ?? row.sourceId;
    const key = `${row.channelId}:${id}`;
    const existing = deduped.get(key);
    if (existing && existing.sourceTable === "Message") continue;
    if (existing && row.sourceTable === "MessageHistory" && !existing.sourceTable) continue;
    deduped.set(key, {
      id,
      sourceTable: row.sourceTable === "MessageHistory" ? "MessageHistory" : "Message",
      sourceId: row.sourceId,
      channelId: row.channelId,
      channelName: row.channelName || "",
      channelIcon: row.channelIcon,
      channelKolNickname: row.channelKolNickname,
      content: row.content,
      images: row.images,
      ocrTexts: (() => {
        const archivedOcr = row.sourceTable === "MessageHistory"
          ? extractSuccessfulOcrFromJson(row.images)
          : [];
        const liveOcr = parseStringArray(row.ocrTextsJson);
        return liveOcr.length > 0 ? liveOcr : archivedOcr;
      })(),
      messageAt: row.messageAt,
      action: row.action as LedgerAction,
      confidence: row.confidence,
      matched: parseStringArray(row.matchedJson),
      signalContextVersion: row.signalContextVersion,
      ruleVersion: row.ruleVersion,
    });
  }
  const dedupedRows = Array.from(deduped.values()).sort((a, b) => {
    const byTime = a.messageAt.getTime() - b.messageAt.getTime();
    return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
  });

  return {
    version,
    rows: dedupedRows,
    complete,
    activeChannelCount: version.activeChannelCount,
    completedChannelCount: version.completedChannelCount,
    coverageChecked: windowCoverage !== null,
    sourceCount: windowCoverage ? Number(windowCoverage.sourceCount) : null,
    classifiedCount: windowCoverage ? Number(windowCoverage.classifiedCount) : null,
    pendingTaskCount: windowCoverage ? Number(windowCoverage.pendingTaskCount) : null,
    failedTaskCount: windowCoverage ? Number(windowCoverage.failedTaskCount) : null,
  };
}
