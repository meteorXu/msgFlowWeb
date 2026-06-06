import { createHash } from "crypto";
import { prisma } from "@/lib/db";

const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;
const MAX_PAIR_FAILURES = 5;
const MAX_IP_FAILURES = 30;

interface LoginBucket {
  count: number;
  firstAt: number;
  lockedUntil?: number;
}

interface RateLimitResult {
  limited: boolean;
  retryAfterSec?: number;
}

function hashPart(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function clientIp(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (
    forwarded ||
    req.headers.get("x-real-ip") ||
    req.headers.get("cf-connecting-ip") ||
    "unknown"
  );
}

function bucketKey(kind: "pair" | "ip", req: Request, username?: string): string {
  const ip = clientIp(req);
  const identity = kind === "pair" ? `${ip}:${username?.toLowerCase().trim() || "blank"}` : ip;
  return `admin_login:${kind}:${hashPart(identity)}`;
}

function parseBucket(value: string | null | undefined): LoginBucket | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Partial<LoginBucket>;
    if (typeof parsed.count !== "number" || typeof parsed.firstAt !== "number") return null;
    return {
      count: parsed.count,
      firstAt: parsed.firstAt,
      lockedUntil: typeof parsed.lockedUntil === "number" ? parsed.lockedUntil : undefined,
    };
  } catch {
    return null;
  }
}

function normalizeBucket(bucket: LoginBucket | null, now: number): LoginBucket {
  if (!bucket || now - bucket.firstAt > WINDOW_MS) {
    return { count: 0, firstAt: now };
  }
  return bucket;
}

function limitedBy(bucket: LoginBucket | null, now: number): RateLimitResult {
  if (bucket?.lockedUntil && bucket.lockedUntil > now) {
    return {
      limited: true,
      retryAfterSec: Math.ceil((bucket.lockedUntil - now) / 1000),
    };
  }
  return { limited: false };
}

async function readBucket(key: string): Promise<LoginBucket | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key },
    select: { value: true },
  });
  return parseBucket(row?.value);
}

async function writeBucket(key: string, bucket: LoginBucket): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(bucket), description: "Admin login rate limit bucket" },
    create: {
      key,
      value: JSON.stringify(bucket),
      description: "Admin login rate limit bucket",
    },
  });
}

export async function checkAdminLoginRateLimit(req: Request, username: string): Promise<RateLimitResult> {
  const now = Date.now();
  const pairKey = bucketKey("pair", req, username);
  const ipKey = bucketKey("ip", req);
  const buckets = await Promise.all([readBucket(pairKey), readBucket(ipKey)]);

  for (const bucket of buckets) {
    const limited = limitedBy(bucket, now);
    if (limited.limited) return limited;
  }

  return { limited: false };
}

export async function recordAdminLoginFailure(req: Request, username: string): Promise<RateLimitResult> {
  const now = Date.now();
  const pairKey = bucketKey("pair", req, username);
  const ipKey = bucketKey("ip", req);
  const [pairBucket, ipBucket] = await Promise.all([readBucket(pairKey), readBucket(ipKey)]);
  const updates: Array<[string, LoginBucket, number]> = [
    [pairKey, normalizeBucket(pairBucket, now), MAX_PAIR_FAILURES],
    [ipKey, normalizeBucket(ipBucket, now), MAX_IP_FAILURES],
  ];

  let retryAfterSec: number | undefined;

  for (const [key, bucket, maxFailures] of updates) {
    bucket.count += 1;
    if (bucket.count >= maxFailures) {
      bucket.lockedUntil = now + LOCK_MS;
      retryAfterSec = Math.max(retryAfterSec ?? 0, Math.ceil(LOCK_MS / 1000));
    }
    await writeBucket(key, bucket);
  }

  return retryAfterSec ? { limited: true, retryAfterSec } : { limited: false };
}

export async function clearAdminLoginFailure(req: Request, username: string): Promise<void> {
  await prisma.systemSettings.deleteMany({
    where: { key: bucketKey("pair", req, username) },
  });
}
