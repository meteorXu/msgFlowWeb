import { createHash } from "node:crypto";
import { getRedisClient } from "@/lib/cache";

export interface AiRateLimitPolicy {
  scope: string;
  limit: number;
  windowSeconds: number;
}

export interface AiRateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export const KOL_CHANNEL_RATE_LIMIT: AiRateLimitPolicy = {
  scope: "kol_compare_channel",
  limit: 200,
  windowSeconds: 60 * 60,
};

export const KOL_COMPARE_RATE_LIMIT: AiRateLimitPolicy = {
  scope: "kol_compare",
  limit: 6,
  windowSeconds: 60 * 60,
};

type LocalBucket = {
  count: number;
  expiresAt: number;
};

const localBuckets = new Map<string, LocalBucket>();

const INCREMENT_WITH_TTL = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
return { count, ttl }
`;

function rateLimitKey(userId: string, scope: string): string {
  const userHash = createHash("sha256").update(userId).digest("hex").slice(0, 24);
  return `ai_rate:${scope}:${userHash}`;
}

function localRateLimit(key: string, policy: AiRateLimitPolicy): AiRateLimitResult {
  const now = Date.now();
  const current = localBuckets.get(key);
  const bucket = !current || current.expiresAt <= now
    ? { count: 0, expiresAt: now + policy.windowSeconds * 1000 }
    : current;
  bucket.count += 1;
  localBuckets.set(key, bucket);

  return {
    allowed: bucket.count <= policy.limit,
    limit: policy.limit,
    remaining: Math.max(0, policy.limit - bucket.count),
    retryAfterSec: Math.max(1, Math.ceil((bucket.expiresAt - now) / 1000)),
  };
}

export async function consumeAiRateLimit(
  userId: string,
  policy: AiRateLimitPolicy,
): Promise<AiRateLimitResult> {
  const key = rateLimitKey(userId, policy.scope);
  const redis = getRedisClient();
  if (!redis) return localRateLimit(key, policy);

  try {
    const raw = await redis.eval(
      INCREMENT_WITH_TTL,
      1,
      key,
      String(policy.windowSeconds),
    ) as unknown;
    const [countValue, ttlValue] = Array.isArray(raw) ? raw : [];
    const count = Number(countValue);
    const retryAfterSec = Math.max(1, Number(ttlValue) || policy.windowSeconds);
    if (!Number.isFinite(count) || count < 1) throw new Error("invalid rate-limit response");

    return {
      allowed: count <= policy.limit,
      limit: policy.limit,
      remaining: Math.max(0, policy.limit - count),
      retryAfterSec,
    };
  } catch {
    return localRateLimit(key, policy);
  }
}

export function aiRateLimitHeaders(result: AiRateLimitResult): HeadersInit {
  return {
    "Retry-After": String(result.retryAfterSec),
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
}

export function resetAiRateLimitsForTests(): void {
  localBuckets.clear();
}
