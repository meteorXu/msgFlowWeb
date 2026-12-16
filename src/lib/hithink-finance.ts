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

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * One request to the official service.
 *
 * Returns the data of a successful call and `null` for everything else: a
 * missing key, a business error, a timeout. The caller degrades - a missing
 * market fact must never break a page.
 */
export async function hithinkGet<T>(
  path: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T | null> {
  const apiKey = hithinkApiKey();
  if (!apiKey) return null;

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const url = `${HITHINK_API_BASE}${path}${search.toString() ? `?${search}` : ""}`;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { "X-api-key": apiKey, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        logWarn("hithink", "http_error", { path, status: response.status });
        return null;
      }
      const envelope = (await response.json()) as HithinkEnvelope<T>;
      if (envelope.code === 0) return envelope.data;
      // 4001 is the rate limit: back off and try again.
      if (envelope.code === 4001 && attempt < MAX_ATTEMPTS) {
        await sleep(500 * attempt);
        continue;
      }
      logWarn("hithink", "business_error", {
        path,
        code: envelope.code,
        requestId: envelope.request_id ?? null,
      });
      return null;
    } catch (error) {
      logWarn("hithink", "request_failed", {
        path,
        attempt,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }
  return null;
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
