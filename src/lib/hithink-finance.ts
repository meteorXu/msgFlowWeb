/**
 * The client of the official Tonghuashun financial data service.
 *
 * The service answers with an envelope: `{code, message, request_id, data}`.
 * HTTP 200 is not a success - the business code decides. The key comes from
 * the environment and is never written to a log line, a report or a response.
 *
 * The contract (https://github.com/Hithink-Tech-Org/Financial-API):
 *   - base url `https://fuyao.aicubes.cn`, the key in the header `X-api-key`
 *   - `code == 0` is a success, `4001` is a rate limit (retry with a backoff)
 *   - the dates and the trading day windows are read in Asia/Shanghai
 */
import { getRedisClient } from "@/lib/cache";
import { logInfo, logWarn } from "@/lib/server-log";

export const HITHINK_API_BASE = "https://fuyao.aicubes.cn";

export interface HithinkEnvelope<T> {
  code: number;
  message?: string;
  request_id?: string;
  data: T | null;
}

export function hithinkApiKey(): string | null {
  const key = process.env.HITHINK_FINANCE_API_KEY?.trim();
  return key ? key : null;
}

export function hithinkEnabled(): boolean {
  return hithinkApiKey() !== null;
}

export class HithinkBusinessError extends Error {
  readonly code: number;
  readonly requestId: string | null;
  constructor(code: number, message: string, requestId: string | null) {
    super(`hithink_code_${code}`);
    this.code = code;
    this.requestId = requestId;
  }
}

export type HithinkFailureKind =
  | "network"
  | "http"
  | "rate_limit"
  | "config"
  | "invalid_json"
  | "business"
  | "invalid_response";

export class HithinkRequestError extends Error {
  readonly kind: HithinkFailureKind;
  /** True when the failure is about the provider/credential/timeout rather
   * than one symbol's answer. Only provider-wide failures may open a circuit. */
  readonly providerWide: boolean;
  readonly status: number | null;
  readonly code: number | null;
  readonly requestId: string | null;

  constructor(
    kind: HithinkFailureKind,
    message: string,
    options: {
      providerWide: boolean;
      status?: number | null;
      code?: number | null;
      requestId?: string | null;
    },
  ) {
    super(message);
    this.name = "HithinkRequestError";
    this.kind = kind;
    this.providerWide = options.providerWide;
    this.status = options.status ?? null;
    this.code = options.code ?? null;
    this.requestId = options.requestId ?? null;
  }
}

export type HithinkResult<T> =
  | { ok: true; data: T | null }
  | { ok: false; error: HithinkRequestError };

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

/**
 * The budget of the key, measured from the answers of the service.
 *
 * The service answers with `X-RateLimit-Limit` and `X-RateLimit-Remaining`:
 * the limit is 15 requests and the bucket refills at about two requests a
 * second (measured on 2026-12-17: a burst of twenty parallel calls left 5.5
 * remaining and the bucket was full again five seconds later).
 *
 * The daily facts cost four or five calls a day, so they are far below the
 * limit. The calls that are not daily (the corporate actions of every code
 * the simulation trades) would not fit - those go through the market dumps,
 * one download instead of hundreds of requests.
 *
 * The client still paces itself: when the bucket is nearly empty it waits a
 * moment, so a burst of callers spreads itself instead of hitting the limit.
 */
const RATE_LIMIT_HEADERS = {
  limit: "x-ratelimit-limit",
  remaining: "x-ratelimit-remaining",
} as const;

let lastKnownRemaining = Number.POSITIVE_INFINITY;

function readBudget(headers: Headers): void {
  const raw = headers.get(RATE_LIMIT_HEADERS.remaining);
  if (raw === null) return;
  const value = Number(raw);
  if (Number.isFinite(value)) lastKnownRemaining = value;
}

/** Wait a little when the bucket is nearly empty. */
async function paceAgainstBudget(): Promise<void> {
  if (!Number.isFinite(lastKnownRemaining)) return;
  if (lastKnownRemaining >= 2) return;
  // Two requests a second: a bucket that is empty needs half a second per
  // token. Waiting a second buys a couple of tokens.
  await sleep(1000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One request to the official service, preserving whether a failure is
 * provider-wide. The existing hithinkGet() wrapper still degrades to null;
 * the paper-market circuit breaker uses the detailed result so a per-symbol
 * business error or malformed payload cannot block every later symbol.
 */
export async function hithinkGetDetailed<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<HithinkResult<T>> {
  const apiKey = hithinkApiKey();
  if (!apiKey) {
    return {
      ok: false,
      error: new HithinkRequestError("config", "hithink_api_key_missing", {
        providerWide: true,
      }),
    };
  }

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const url = `${HITHINK_API_BASE}${path}${search.toString() ? `?${search}` : ""}`;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await paceAgainstBudget();
      const response = await fetch(url, {
        headers: { "X-api-key": apiKey, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      readBudget(response.headers);
      if (!response.ok) {
        const status = response.status;
        logWarn("hithink", "http_error", { path, status });
        const providerWide =
          status === 401 || status === 403 || status === 429 || status >= 500;
        return {
          ok: false,
          error: new HithinkRequestError(
            status === 429 ? "rate_limit" : "http",
            `hithink_http_${status}`,
            {
              providerWide,
              status,
            },
          ),
        };
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (error) {
        logWarn("hithink", "invalid_json", {
          path,
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          ok: false,
          error: new HithinkRequestError(
            "invalid_json",
            error instanceof Error ? error.message : String(error),
            { providerWide: true, status: response.status },
          ),
        };
      }

      const envelope =
        payload !== null && typeof payload === "object"
          ? (payload as Partial<HithinkEnvelope<T>>)
          : null;
      if (!envelope || typeof envelope.code !== "number") {
        logWarn("hithink", "invalid_response", { path });
        return {
          ok: false,
          error: new HithinkRequestError(
            "invalid_response",
            "hithink_invalid_response",
            { providerWide: false, status: response.status },
          ),
        };
      }
      if (envelope.code === 0) {
        return { ok: true, data: (envelope.data ?? null) as T | null };
      }
      // 4001 is the rate limit: back off and try again.
      if (envelope.code === 4001 && attempt < MAX_ATTEMPTS) {
        await sleep(500 * attempt);
        continue;
      }
      if (envelope.code === 4001) {
        logWarn("hithink", "rate_limit_exhausted", {
          path,
          requestId: envelope.request_id ?? null,
        });
        return {
          ok: false,
          error: new HithinkRequestError("rate_limit", "hithink_code_4001", {
            providerWide: true,
            status: response.status,
            code: envelope.code,
            requestId: envelope.request_id ?? null,
          }),
        };
      }
      logWarn("hithink", "business_error", {
        path,
        code: envelope.code,
        requestId: envelope.request_id ?? null,
      });
      return {
        ok: false,
        error: new HithinkRequestError("business", `hithink_code_${envelope.code}`, {
          providerWide: false,
          status: response.status,
          code: envelope.code,
          requestId: envelope.request_id ?? null,
        }),
      };
    } catch (error) {
      logWarn("hithink", "request_failed", {
        path,
        attempt,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        ok: false,
        error: new HithinkRequestError(
          "network",
          error instanceof Error ? error.message : String(error),
          { providerWide: true },
        ),
      };
    }
  }

  return {
    ok: false,
    error: new HithinkRequestError("rate_limit", "hithink_code_4001", {
      providerWide: true,
      code: 4001,
    }),
  };
}

/**
 * Compatibility wrapper for page/data callers that only need a nullable value.
 * The detailed function above is the one the paper desk uses for failure
 * classification.
 */
export async function hithinkGet<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T | null> {
  const result = await hithinkGetDetailed<T>(path, params);
  return result.ok ? result.data : null;
}

/** The envelope of the trading days, the shape the calendar parser expects. */
export async function hithinkTradingDays(): Promise<HithinkEnvelope<unknown> | null> {
  const apiKey = hithinkApiKey();
  if (!apiKey) return null;
  try {
    const response = await fetch(`${HITHINK_API_BASE}/api/a-share/calendar/trading-days`, {
      headers: { "X-api-key": apiKey, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return (await response.json()) as HithinkEnvelope<unknown>;
  } catch {
    return null;
  }
}

export function logHithinkSource(source: string, ok: boolean): void {
  logInfo("hithink", "source", { source, ok });
}

/**
 * A daily fact, cached by day.
 *
 * Two rules:
 *   - a call that fails is **not** cached as an empty answer. A rate limit
 *     must not leave the day without its facts for a whole day;
 *   - the last good answer stays readable for a month, so a day that was
 *     fetched before a failure still has its facts.
 */
export async function hithinkGetCached<T>(
  cacheKey: string,
  ttlSeconds: number,
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T | null> {
  const redis = getRedisClient();
  if (redis) {
    try {
      const hit = await redis.get(cacheKey);
      if (hit) return JSON.parse(hit) as T;
    } catch {
      // The cache is an optimisation: without it the call goes out.
    }
  }

  const value = await hithinkGet<T>(path, params);
  if (value === null) {
    // The last good answer, even if it is older than the day.
    if (redis) {
      try {
        const stale = await redis.get(`${cacheKey}:last-good`);
        if (stale) return JSON.parse(stale) as T;
      } catch {
        // Best effort.
      }
    }
    return null;
  }

  if (redis) {
    try {
      const serialized = JSON.stringify(value);
      await redis.set(cacheKey, serialized, "EX", ttlSeconds);
      await redis.set(`${cacheKey}:last-good`, serialized, "EX", 30 * 24 * 3600);
    } catch {
      // Best effort.
    }
  }
  return value;
}
