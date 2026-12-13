import { getRedisClient } from "@/lib/cache";
import { POLL_TIERS, type PollTier } from "@/lib/poll-tier";

/**
 * Workers report each lane's measured wall time after every pass. The fast
 * lane runs every 15 seconds, so an upsert per report turns one hot row into a
 * constant stream of WAL and autovacuum work.
 *
 * Two layers:
 *   1. Redis keeps the latest snapshot, so readers always see fresh data.
 *   2. SystemSettings is written at most once per minute per lane and remains
 *      the cold-start / Redis-down fallback.
 */

export interface RuntimeStatSnapshot {
  lane: PollTier;
  wallMs: number;
  tasks: number | null;
  at: string;
}

export const RUNTIME_STATS_PERSIST_INTERVAL_MS = 60_000;
export const RUNTIME_STATS_REDIS_TTL_SECONDS = 600;

export function runtimeStatsSettingKey(lane: PollTier): string {
  return `runtime_stats_${lane}`;
}

export function normalizeRuntimeStatSnapshot(
  input: unknown,
): RuntimeStatSnapshot | null {
  if (!input || typeof input !== "object") return null;
  const body = input as Record<string, unknown>;
  const lane = String(body.lane ?? "").trim().toLowerCase();
  if (!(POLL_TIERS as readonly string[]).includes(lane)) return null;

  const wallMs = Number(body.wallMs);
  if (!Number.isFinite(wallMs) || wallMs < 0) return null;

  const rawTasks = Number(body.tasks);
  return {
    lane: lane as PollTier,
    wallMs: Math.round(wallMs),
    tasks: Number.isFinite(rawTasks) ? Math.round(rawTasks) : null,
    at: new Date().toISOString(),
  };
}

/**
 * Decide whether this report should hit the database. A missing or broken
 * timestamp means "write": cold starts must reseed the fallback row.
 */
export function shouldPersistRuntimeStat(
  previousPersistedAt: string | null | undefined,
  now: number,
  intervalMs: number = RUNTIME_STATS_PERSIST_INTERVAL_MS,
): boolean {
  if (!previousPersistedAt) return true;
  const previous = Date.parse(previousPersistedAt);
  if (!Number.isFinite(previous)) return true;
  return now - previous >= intervalMs;
}

function redisKey(lane: PollTier): string {
  return `runtime_stats:${lane}`;
}

export async function writeRuntimeStatSnapshot(
  snapshot: RuntimeStatSnapshot,
): Promise<void> {
  const redis = getRedisClient();
  if (!redis) return;
  try {
    await redis.set(
      redisKey(snapshot.lane),
      JSON.stringify(snapshot),
      "EX",
      RUNTIME_STATS_REDIS_TTL_SECONDS,
    );
  } catch {
    // Metrics are advisory; a Redis failure must not fail the report.
  }
}

export async function readRuntimeStatSnapshot(
  lane: PollTier,
): Promise<RuntimeStatSnapshot | null> {
  const redis = getRedisClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(redisKey(lane));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as RuntimeStatSnapshot;
    if (!parsed || parsed.lane !== lane) return null;
    if (typeof parsed.wallMs !== "number" || !Number.isFinite(parsed.wallMs)) {
      return null;
    }
    return {
      lane,
      wallMs: parsed.wallMs,
      tasks: typeof parsed.tasks === "number" ? parsed.tasks : null,
      at: typeof parsed.at === "string" ? parsed.at : "",
    };
  } catch {
    return null;
  }
}