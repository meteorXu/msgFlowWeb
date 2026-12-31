import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { PAPER_BACKFILL_DAYS, runPaperDesk } from "@/lib/paper-desk";
import {
  buildChannelClassificationRunKey,
  runSignalClassification,
} from "@/lib/signal-classification";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";
import {
  SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
  isSignalTradingChannel,
} from "@/lib/signal-classification-scope";

type DbClient = PrismaClient | Prisma.TransactionClient;

export const PAPER_REBUILD_JOB_LEASE_MS = 15 * 60_000;
export const PAPER_REBUILD_JOB_RETRY_DELAY_MS = 60_000;
export const PAPER_REBUILD_JOB_HEARTBEAT_MS = 60_000;

/**
 * Optional fixed lower boundary for every durable full paper rebuild.
 *
 * Full rebuilds replace a channel's entire derived paper history. When the
 * operator sets PAPER_REBUILD_FLOOR_ISO, every job (classification, digest,
 * override, admin, or full backfill) is bounded by max(asOf - 90d, floor)
 * so an event-driven job cannot silently re-expand the rebuild to 90 days and
 * erase data outside the intended recovery window.
 */
export function paperRebuildFloor(env: Record<string, string | undefined> = process.env): Date | null {
  const raw = env.PAPER_REBUILD_FLOOR_ISO?.trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`PAPER_REBUILD_FLOOR_ISO is not a valid ISO timestamp: ${raw}`);
  }
  return parsed;
}

export function paperRebuildStart(asOf: Date, floor: Date | null = paperRebuildFloor()): Date {
  const rollingStart = new Date(asOf.getTime() - PAPER_BACKFILL_DAYS * 86_400_000);
  return floor && floor.getTime() > rollingStart.getTime() ? floor : rollingStart;
}

/**
 * Replay boundary for the legacy rolling-window route
 * (`POST /api/cron/paper?days=N&write=1`).
 *
 * The rolling window alone silently re-expands a diagnostic replay past the
 * operator's fixed lower boundary: with days=90 it re-collects every signal
 * older than the floor and rewrites the channel's derived history outside the
 * intended recovery window (this is what pulled 2026-12-02..12-14 signals back
 * into 潘凤 on 2026-12-31). The route therefore uses max(asOf - days, floor),
 * so a floor that is closer than the rolling window wins and an unset floor
 * keeps the historical rolling-window behaviour.
 *
 * Pure: the caller may pass the floor explicitly (tests); omitting it reads
 * PAPER_REBUILD_FLOOR_ISO through paperRebuildFloor().
 */
export function paperReplayStart(
  asOf: Date,
  days: number,
  floor: Date | null = paperRebuildFloor(),
): Date {
  const rollingStart = new Date(asOf.getTime() - days * 86_400_000);
  return floor && floor.getTime() > rollingStart.getTime() ? floor : rollingStart;
}

export interface PaperRebuildJobRecord {
  id: string;
  channelId: string;
  signalContextVersion: number;
  needsClassification: boolean;
  requestVersion: number;
  status: string;
  attempts: number;
  availableAt: Date;
  claimedAt: Date | null;
  claimToken: string | null;
  lastError: string | null;
  lastReason: string | null;
  completedVersion: number | null;
  /**
   * Earliest signal the replay must cover; null means a full rebuild is
   * required (no trustworthy checkpoint, or a rule/context change). Racing
   * requests merge to the earliest boundary; either side being null forces a
   * full rebuild.
   */
  affectedFrom: Date | null;
  createdAt: Date;
  updatedAt: Date;
  completedAt: Date | null;
}

export interface EnqueuePaperRebuildInput {
  channelId: string;
  signalContextVersion: number;
  needsClassification: boolean;
  reason: string;
  /**
   * Bounded replay boundary. Omit (or pass null) for a full rebuild; the
   * merge rule keeps the earliest requested boundary, and any null side wins
   * the full rebuild.
   */
  affectedFrom?: Date | null;
}

export interface EnqueueAllPaperRebuildsOptions {
  reason?: string;
  needsClassification?: boolean;
  /** Queue only channels that lack a completed classification for the current rule. */
  onlyMissingClassification?: boolean;
}

export interface EnqueueAllPaperRebuildsResult {
  eligibleChannels: number;
  enqueuedJobs: number;
  skippedCompletedChannels: number;
  jobs: PaperRebuildJobRecord[];
}

export interface PaperRebuildClaim {
  id: string;
  channelId: string;
  signalContextVersion: number;
  needsClassification: boolean;
  requestVersion: number;
  claimToken: string;
  affectedFrom: Date | null;
}

export type PaperRebuildCompleteResult = "completed" | "requeued" | "stale_claim";
export type PaperRebuildFailResult = "failed" | "requeued" | "stale_claim";

export interface DrainPaperRebuildJobsOptions {
  db?: DbClient;
  limit?: number;
  now?: Date;
  nowFactory?: () => Date;
  heartbeatMs?: number;
  classify?: typeof runSignalClassification;
  rebuild?: typeof runPaperDesk;
  loadChannel?: (channelId: string) => Promise<PaperRebuildChannelEligibility | null>;
}

export interface PaperRebuildChannelEligibility {
  isActive: boolean;
  isListed: boolean;
  category: string | null;
  signalsEnabled: boolean;
}

export interface DrainedPaperRebuildJob {
  channelId: string;
  signalContextVersion: number;
  requestVersion: number;
  classified: boolean;
  status: "completed" | "requeued" | "failed";
  error?: string;
}

export interface DrainPaperRebuildJobsResult {
  recoveredLeases: number;
  claimed: number;
  completed: number;
  requeued: number;
  failed: number;
  jobs: DrainedPaperRebuildJob[];
}

function assertPositiveContext(input: EnqueuePaperRebuildInput) {
  if (!input.channelId.trim()) {
    throw new Error("channelId is required to enqueue a paper rebuild job");
  }
  if (!Number.isSafeInteger(input.signalContextVersion) || input.signalContextVersion < 1) {
    throw new Error("signalContextVersion must be a positive safe integer");
  }
}

function leaseCutoff(now: Date, leaseMs: number): Date {
  return new Date(now.getTime() - leaseMs);
}

function retryAt(now: Date, retryDelayMs: number): Date {
  return new Date(now.getTime() + retryDelayMs);
}

export async function enqueuePaperRebuild(
  db: DbClient,
  input: EnqueuePaperRebuildInput,
  options: { now?: Date } = {},
): Promise<PaperRebuildJobRecord> {
  assertPositiveContext(input);
  const now = options.now ?? new Date();
  const affectedFrom = input.affectedFrom ?? null;
  const rows = await db.$queryRaw<PaperRebuildJobRecord[]>(Prisma.sql`
    INSERT INTO "PaperRebuildJob" (
      "id", "channelId", "signalContextVersion", "needsClassification",
      "requestVersion", "status", "attempts", "availableAt", "lastReason",
      "affectedFrom", "createdAt", "updatedAt"
    )
    VALUES (
      ${randomUUID()}, ${input.channelId.trim()}, ${input.signalContextVersion},
      ${input.needsClassification}, 1, 'pending', 0, ${now}, ${input.reason.slice(0, 500)},
      ${affectedFrom}, ${now}, ${now}
    )
    ON CONFLICT ("channelId") DO UPDATE SET
      "signalContextVersion" = GREATEST(
        "PaperRebuildJob"."signalContextVersion",
        EXCLUDED."signalContextVersion"
      ),
      "needsClassification" = CASE
        WHEN "PaperRebuildJob"."status" = 'completed'
          THEN EXCLUDED."needsClassification"
        ELSE "PaperRebuildJob"."needsClassification" OR EXCLUDED."needsClassification"
      END,
      "affectedFrom" = CASE
        WHEN "PaperRebuildJob"."status" = 'completed'
          THEN EXCLUDED."affectedFrom"
        WHEN "PaperRebuildJob"."affectedFrom" IS NULL
          OR EXCLUDED."affectedFrom" IS NULL
          THEN NULL
        ELSE LEAST("PaperRebuildJob"."affectedFrom", EXCLUDED."affectedFrom")
      END,
      "requestVersion" = "PaperRebuildJob"."requestVersion" + 1,
      "status" = 'pending',
      "availableAt" = EXCLUDED."availableAt",
      "claimedAt" = NULL,
      "claimToken" = NULL,
      "lastError" = NULL,
      "lastReason" = EXCLUDED."lastReason",
      "completedVersion" = NULL,
      "completedAt" = NULL,
      "updatedAt" = EXCLUDED."updatedAt"
    RETURNING
      "id", "channelId", "signalContextVersion", "needsClassification",
      "requestVersion", "status", "attempts", "availableAt", "claimedAt",
      "claimToken", "lastError", "lastReason", "completedVersion", "affectedFrom",
      "createdAt", "updatedAt", "completedAt"
  `);
  const job = rows[0];
  if (!job) throw new Error("paper rebuild enqueue returned no row");
  return job;
}

/**
 * Queue every classified KOL channel for a context-safe full replay.
 *
 * Classification covers the complete classification scope because disabled
 * channels still need plan/review/research labels. The durable drain decides
 * per channel whether its buy/sell verdicts may be replayed into the paper
 * desk; `signalsEnabled` gates that replay, not classification.
 */
export async function enqueueAllPaperRebuilds(
  db: DbClient = prisma,
  options: EnqueueAllPaperRebuildsOptions = {},
): Promise<EnqueueAllPaperRebuildsResult> {
  const channels = await db.channel.findMany({
    where: SIGNAL_CLASSIFICATION_CHANNEL_WHERE,
    select: { id: true, signalContextVersion: true },
    orderBy: { id: "asc" },
  });
  const reason = (
    options.reason ?? `all-channel-backfill:${SIGNAL_RULE_VERSION}:90d`
  ).slice(0, 500);
  const needsClassification = options.needsClassification ?? true;
  let targetChannels = channels;
  let skippedCompletedChannels = 0;
  if (options.onlyMissingClassification) {
    const completedRuns = await db.$queryRaw<Array<{
      channelId: string | null;
      signalContextVersion: number | null;
    }>>(Prisma.sql`
      SELECT DISTINCT "channelId", "signalContextVersion"
      FROM "SignalClassificationRun"
      WHERE "ruleVersion" = ${SIGNAL_RULE_VERSION}
        AND status = 'completed'
    `);
    const fullCorpusCompleted = completedRuns.some((row) => row.channelId == null);
    const completedKeys = new Set(
      completedRuns
        .filter((row) => row.channelId != null && row.signalContextVersion != null)
        .map((row) => `${row.channelId}:${row.signalContextVersion}`),
    );
    targetChannels = fullCorpusCompleted
      ? []
      : channels.filter(
          (channel) => !completedKeys.has(`${channel.id}:${channel.signalContextVersion}`),
        );
    skippedCompletedChannels = channels.length - targetChannels.length;
  }
  const jobs: PaperRebuildJobRecord[] = [];
  for (const channel of targetChannels) {
    jobs.push(
      await enqueuePaperRebuild(db, {
        channelId: channel.id,
        signalContextVersion: channel.signalContextVersion,
        needsClassification,
        reason,
      }),
    );
  }
  return {
    eligibleChannels: channels.length,
    enqueuedJobs: jobs.length,
    skippedCompletedChannels,
    jobs,
  };
}

/** Return expired worker leases to pending without touching fresh claims. */
export async function recoverExpiredPaperRebuildLeases(
  db: DbClient = prisma,
  options: { now?: Date; leaseMs?: number } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const leaseMs = Math.max(1, Math.floor(options.leaseMs ?? PAPER_REBUILD_JOB_LEASE_MS));
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "PaperRebuildJob"
    SET "status" = 'pending', "claimedAt" = NULL, "claimToken" = NULL,
        "availableAt" = ${now}, "updatedAt" = ${now}
    WHERE "status" = 'processing'
      AND "claimedAt" IS NOT NULL
      AND "claimedAt" < ${leaseCutoff(now, leaseMs)}
    RETURNING "id"
  `);
  return rows.length;
}

export async function claimNextPaperRebuildJob(
  db: DbClient = prisma,
  options: { now?: Date; claimToken?: string } = {},
): Promise<PaperRebuildClaim | null> {
  const now = options.now ?? new Date();
  const claimToken = options.claimToken ?? randomUUID();
  const rows = await db.$queryRaw<PaperRebuildJobRecord[]>(Prisma.sql`
    WITH candidate AS (
      SELECT "id" FROM "PaperRebuildJob"
      WHERE "status" = 'pending' AND "availableAt" <= ${now}
      ORDER BY "availableAt" ASC, "createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "PaperRebuildJob" AS job
    SET "status" = 'processing', "claimedAt" = ${now},
        "claimToken" = ${claimToken}, "updatedAt" = ${now}
    FROM candidate
    WHERE job."id" = candidate."id"
    RETURNING
      job."id", job."channelId", job."signalContextVersion",
      job."needsClassification", job."requestVersion", job."status",
      job."attempts", job."availableAt", job."claimedAt", job."claimToken",
      job."lastError", job."lastReason", job."completedVersion", job."affectedFrom",
      job."createdAt", job."updatedAt", job."completedAt"
  `);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    channelId: row.channelId,
    signalContextVersion: row.signalContextVersion,
    needsClassification: row.needsClassification,
    requestVersion: row.requestVersion,
    claimToken,
    affectedFrom: row.affectedFrom ?? null,
  };
}

/**
 * Extend a live lease. A recovered worker whose token or request version is
 * stale cannot renew and therefore cannot overwrite newer derived state.
 */
export async function renewPaperRebuildLease(
  db: DbClient,
  input: {
    id: string;
    claimToken: string;
    requestVersion: number;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    UPDATE "PaperRebuildJob"
    SET "claimedAt" = ${now}, "updatedAt" = ${now}
    WHERE "id" = ${input.id} AND "status" = 'processing'
      AND "claimToken" = ${input.claimToken}
      AND "requestVersion" = ${input.requestVersion}
    RETURNING "id"
  `);
  return rows.length > 0;
}

/**
 * Validate a worker immediately before it writes derived paper state.
 *
 * The query locks the job row until the caller's transaction ends. An enqueue
 * racing this write therefore either lands first (making this claim stale and
 * aborting the write) or waits and increments requestVersion for a follow-up
 * rebuild after the current transaction commits.
 */
export async function assertPaperRebuildPersistAllowed(
  db: DbClient,
  input: PaperRebuildClaim & { now?: Date; leaseMs?: number },
): Promise<void> {
  const now = input.now ?? new Date();
  const leaseMs = Math.max(1, Math.floor(input.leaseMs ?? PAPER_REBUILD_JOB_LEASE_MS));
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "PaperRebuildJob"
    WHERE "id" = ${input.id}
      AND "channelId" = ${input.channelId}
      AND "signalContextVersion" = ${input.signalContextVersion}
      AND "status" = 'processing'
      AND "claimToken" = ${input.claimToken}
      AND "requestVersion" = ${input.requestVersion}
      AND "claimedAt" IS NOT NULL
      AND "claimedAt" >= ${leaseCutoff(now, leaseMs)}
    FOR UPDATE
  `);
  if (rows.length === 0) {
    throw new Error(
      `paper rebuild claim ${input.id} v${input.requestVersion} is stale; refusing to write derived state`,
    );
  }
}

async function readJobById(db: DbClient, id: string): Promise<PaperRebuildJobRecord | null> {
  const rows = await db.$queryRaw<PaperRebuildJobRecord[]>(Prisma.sql`
    SELECT
      "id", "channelId", "signalContextVersion", "needsClassification",
      "requestVersion", "status", "attempts", "availableAt", "claimedAt",
      "claimToken", "lastError", "lastReason", "completedVersion", "affectedFrom",
      "createdAt", "updatedAt", "completedAt"
    FROM "PaperRebuildJob" WHERE "id" = ${id} LIMIT 1
  `);
  return rows[0] ?? null;
}

export async function completePaperRebuild(
  db: DbClient,
  input: { id: string; claimToken: string; requestVersion: number; now?: Date },
): Promise<PaperRebuildCompleteResult> {
  const now = input.now ?? new Date();
  const rows = await db.$queryRaw<PaperRebuildJobRecord[]>(Prisma.sql`
    UPDATE "PaperRebuildJob"
    SET "status" = 'completed', "claimedAt" = NULL, "claimToken" = NULL,
        "completedVersion" = ${input.requestVersion}, "completedAt" = ${now},
        "updatedAt" = ${now}
    WHERE "id" = ${input.id} AND "status" = 'processing'
      AND "claimToken" = ${input.claimToken}
      AND "requestVersion" = ${input.requestVersion}
    RETURNING
      "id", "channelId", "signalContextVersion", "needsClassification",
      "requestVersion", "status", "attempts", "availableAt", "claimedAt",
      "claimToken", "lastError", "lastReason", "completedVersion", "affectedFrom",
      "createdAt", "updatedAt", "completedAt"
  `);
  if (rows.length > 0) return "completed";
  const current = await readJobById(db, input.id);
  if (!current) return "stale_claim";
  if (current.requestVersion > input.requestVersion || current.status === "pending") {
    return "requeued";
  }
  return "stale_claim";
}

export async function failPaperRebuild(
  db: DbClient,
  input: {
    id: string;
    claimToken: string;
    requestVersion: number;
    error: string;
    now?: Date;
    retryDelayMs?: number;
  },
): Promise<PaperRebuildFailResult> {
  const now = input.now ?? new Date();
  const retryDelayMs = Math.max(0, Math.floor(input.retryDelayMs ?? PAPER_REBUILD_JOB_RETRY_DELAY_MS));
  const rows = await db.$queryRaw<PaperRebuildJobRecord[]>(Prisma.sql`
    UPDATE "PaperRebuildJob"
    SET "status" = 'pending', "attempts" = "attempts" + 1,
        "availableAt" = ${retryAt(now, retryDelayMs)}, "claimedAt" = NULL,
        "claimToken" = NULL, "lastError" = ${input.error.slice(0, 4000)},
        "updatedAt" = ${now}
    WHERE "id" = ${input.id} AND "status" = 'processing'
      AND "claimToken" = ${input.claimToken}
      AND "requestVersion" = ${input.requestVersion}
    RETURNING
      "id", "channelId", "signalContextVersion", "needsClassification",
      "requestVersion", "status", "attempts", "availableAt", "claimedAt",
      "claimToken", "lastError", "lastReason", "completedVersion", "affectedFrom",
      "createdAt", "updatedAt", "completedAt"
  `);
  if (rows.length > 0) return "failed";
  const current = await readJobById(db, input.id);
  if (!current) return "stale_claim";
  if (current.requestVersion > input.requestVersion || current.status === "pending") {
    return "requeued";
  }
  return "stale_claim";
}

export async function drainPaperRebuildJobs(
  options: DrainPaperRebuildJobsOptions = {},
): Promise<DrainPaperRebuildJobsResult> {
  const db = options.db ?? prisma;
  const fixedNow = options.now;
  const nowFactory = options.nowFactory ?? (() => new Date());
  const currentNow = () => fixedNow ?? nowFactory();
  const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 10)));
  const heartbeatMs = Math.max(
    1,
    Math.floor(options.heartbeatMs ?? PAPER_REBUILD_JOB_HEARTBEAT_MS),
  );
  const classify = options.classify ?? runSignalClassification;
  const rebuild = options.rebuild ?? runPaperDesk;
  const rebuildFloor = paperRebuildFloor();
  const loadChannel = options.loadChannel ?? (async (channelId: string) =>
    db.channel.findUnique({
      where: { id: channelId },
      select: {
        isActive: true,
        isListed: true,
        category: true,
        signalsEnabled: true,
      },
    }));
  const rebuildAsOf = currentNow();
  const result: DrainPaperRebuildJobsResult = {
    recoveredLeases: await recoverExpiredPaperRebuildLeases(db, { now: rebuildAsOf }),
    claimed: 0,
    completed: 0,
    requeued: 0,
    failed: 0,
    jobs: [],
  };

  for (let index = 0; index < limit; index += 1) {
    const claim = await claimNextPaperRebuildJob(db, { now: currentNow() });
    if (!claim) break;
    result.claimed += 1;
    let classified = false;
    let heartbeatInFlight = false;
    let heartbeatError: Error | null = null;
    const heartbeat = setInterval(() => {
      if (heartbeatInFlight) return;
      heartbeatInFlight = true;
      void renewPaperRebuildLease(db, {
        id: claim.id,
        claimToken: claim.claimToken,
        requestVersion: claim.requestVersion,
        now: currentNow(),
      })
        .then((renewed) => {
          if (!renewed) {
            heartbeatError = new Error(
              `paper rebuild claim ${claim.id} v${claim.requestVersion} lost its lease`,
            );
            console.error(heartbeatError.message);
          }
        })
        .catch((error: unknown) => {
          heartbeatError = error instanceof Error ? error : new Error(String(error));
          console.error(
            `Paper rebuild lease renewal failed for ${claim.channelId}:`,
            heartbeatError,
          );
        })
        .finally(() => {
          heartbeatInFlight = false;
        });
    }, heartbeatMs);
    heartbeat.unref?.();
    try {
      if (claim.needsClassification) {
        const runKey = buildChannelClassificationRunKey({
          channelId: claim.channelId,
          signalContextVersion: claim.signalContextVersion,
          ruleVersion: SIGNAL_RULE_VERSION,
        });
        const classification = await classify({
          runKey,
          ruleVersion: SIGNAL_RULE_VERSION,
          channelId: claim.channelId,
          signalContextVersion: claim.signalContextVersion,
        });
        if (!classification.completed) {
          throw new Error(`classification run ${runKey} did not complete`);
        }
        classified = true;
      }
      const channel = await loadChannel(claim.channelId);
      if (channel && isSignalTradingChannel(channel)) {
        // A fullRebuild wipes the WHOLE channel before rebuilding, so its
        // replay window MUST cover the channel's entire history - otherwise
        // the delete range exceeds the rebuild range and fills before the
        // window start are silently destroyed (this is what erased 潘凤's
        // 2026-12-18 fills twice: an affectedFrom-bounded replay ran with
        // fullRebuild:true). Positions and NAV are path-dependent, so a
        // suffix-only replay can never be correct anyway. Therefore
        // affectedFrom is deliberately NOT used as paperStart here; the
        // replay always covers the full backfill window, making the delete
        // range equal the rebuild range and the operation idempotent.
        await rebuild({
          channelIds: [claim.channelId],
          asOf: rebuildAsOf,
          paperStart: paperRebuildStart(rebuildAsOf, rebuildFloor),
          fullRebuild: true,
          deps: { loadActiveChannelIds: async () => [claim.channelId] },
          assertPersistAllowed: async (channelId, tx) => {
            await assertPaperRebuildPersistAllowed(tx, {
              ...claim,
              channelId,
              now: currentNow(),
            });
          },
        });
      }
      if (heartbeatError) throw heartbeatError;
      const completion = await completePaperRebuild(db, {
        id: claim.id,
        claimToken: claim.claimToken,
        requestVersion: claim.requestVersion,
        now: currentNow(),
      });
      let status: "completed" | "requeued";
      if (completion === "completed") {
        status = "completed";
        result.completed += 1;
      } else {
        status = "requeued";
        result.requeued += 1;
      }
      result.jobs.push({
        channelId: claim.channelId,
        signalContextVersion: claim.signalContextVersion,
        requestVersion: claim.requestVersion,
        classified,
        status,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failure = await failPaperRebuild(db, {
        id: claim.id,
        claimToken: claim.claimToken,
        requestVersion: claim.requestVersion,
        error: message,
        now: currentNow(),
      });
      const status = failure === "failed" ? "failed" : "requeued";
      result[status] += 1;
      result.jobs.push({
        channelId: claim.channelId,
        signalContextVersion: claim.signalContextVersion,
        requestVersion: claim.requestVersion,
        classified,
        status,
        ...(status === "failed" ? { error: message } : {}),
      });
    } finally {
      clearInterval(heartbeat);
    }
  }

  return result;
}
