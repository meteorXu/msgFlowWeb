import Redis from "ioredis";

type CacheEntry = {
  expiresAt: number;
  value: string;
};

const memoryCache = new Map<string, CacheEntry>();
const inFlightLoads = new Map<string, Promise<unknown>>();

const globalForCache = globalThis as unknown as {
  msgflowRedis: Redis | null | undefined;
};

function getRedis(): Redis | null {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  if (globalForCache.msgflowRedis !== undefined) return globalForCache.msgflowRedis;

  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 800,
    commandTimeout: 800,
  });
  client.on("error", () => {
    // Cache failures must not take down request handling.
  });
  globalForCache.msgflowRedis = client;
  return client;
}

export function getRedisClient(): Redis | null {
  return getRedis();
}

function getMemory(key: string): string | null {
  const hit = memoryCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  return hit.value;
}

function setMemory(key: string, value: string, ttlSeconds: number): void {
  if (memoryCache.size > 500) {
    const now = Date.now();
    for (const [entryKey, entry] of memoryCache) {
      if (entry.expiresAt <= now || memoryCache.size > 450) memoryCache.delete(entryKey);
    }
  }
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + ttlSeconds * 1000,
  });
}

export async function cachedJson<T>(
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<T> {
  const memoryHit = getMemory(key);
  if (memoryHit) return JSON.parse(memoryHit) as T;

  const pending = inFlightLoads.get(key);
  if (pending) return pending as Promise<T>;

  const load = (async (): Promise<T> => {
    const redis = getRedis();
    if (redis) {
      try {
        const redisHit = await redis.get(key);
        if (redisHit) {
          setMemory(key, redisHit, Math.min(ttlSeconds, 5));
          return JSON.parse(redisHit) as T;
        }
      } catch {
        // Fall through to DB and memory cache.
      }
    }

    const value = await loader();
    const serialized = JSON.stringify(value);
    setMemory(key, serialized, ttlSeconds);

    if (redis) {
      try {
        await redis.set(key, serialized, "EX", ttlSeconds);
      } catch {
        // Best-effort cache write.
      }
    }

    return value;
  })();

  inFlightLoads.set(key, load);
  try {
    return await load;
  } finally {
    if (inFlightLoads.get(key) === load) inFlightLoads.delete(key);
  }
}

export async function deleteCache(keys: string[]): Promise<void> {
  for (const key of keys) memoryCache.delete(key);
  const redis = getRedis();
  if (!redis || keys.length === 0) return;
  try {
    await redis.del(...keys);
  } catch {
    // Best-effort invalidation.
  }
}
