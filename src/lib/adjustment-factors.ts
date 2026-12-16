import { cachedJson } from "@/lib/cache";
import { hithinkGet } from "@/lib/hithink-finance";

/**
 * The events of a corporate action (ex dividend, ex rights).
 *
 * On the ex day the price drops by the dividend and by the bonus shares. A
 * simulation that values the position with the raw price sees that drop as a
 * loss of the account, which it is not: the holder got the dividend and more
 * shares.
 *
 * The measured gap on the production data (2026-12-16): the 473 codes that
 * the simulation traded in the last 90 days have 86 corporate actions in the
 * window - 85 cash dividends and two with bonus shares (603596 +42 %,
 * 001309 +40 % and a dividend of 1.5). A cash dividend is a phantom loss of
 * the dividend yield of that position; the two bonus cases are a phantom
 * loss of about a third of the position.
 */
export interface AdjustmentEvent {
  /** The ex date, YYYY-MM-DD (Asia/Shanghai). */
  exDate: string;
  /** The cash dividend per share (before tax). */
  dividendPerShare: number;
  /** The bonus share ratio (0.1 = ten shares for one). */
  perShareBonus: number;
}

const CACHE_TTL_SECONDS = 24 * 3600;

/** The full code of the official service: 600519.SH, 000001.SZ, 8xxxxx.BJ. */
export function hithinkCode(code: string): string {
  const ticker = code.trim().toUpperCase();
  if (/^(60|68|9)/.test(ticker)) return `${ticker}.SH`;
  if (/^(00|30|20)/.test(ticker)) return `${ticker}.SZ`;
  if (/^(4|8)/.test(ticker)) return `${ticker}.BJ`;
  return `${ticker}.SH`;
}

export function parseAdjustmentEvents(payload: unknown): AdjustmentEvent[] {
  const items = (payload as { item?: unknown } | null)?.item;
  if (!Array.isArray(items)) return [];
  const events: AdjustmentEvent[] = [];
  for (const item of items) {
    const row = item as {
      ex_date_ms?: unknown;
      dividend_per_share?: unknown;
      per_share_bonus?: unknown;
    } | null;
    const timestamp = Number(row?.ex_date_ms);
    if (!Number.isFinite(timestamp) || timestamp <= 0) continue;
    const exDate = new Date(timestamp + 8 * 3600_000).toISOString().slice(0, 10);
    events.push({
      exDate,
      dividendPerShare: Number(row?.dividend_per_share) || 0,
      perShareBonus: Number(row?.per_share_bonus) || 0,
    });
  }
  return events;
}

/**
 * The corporate actions of one code inside a window.
 *
 * The answer is cached for a day: the events of a code do not change, and the
 * paper desk replays the same window over and over.
 */
export async function fetchAdjustmentEvents(
  code: string,
  from: string,
  to: string,
): Promise<AdjustmentEvent[]> {
  const key = `hithink:adjustment:${code}:${from}:${to}`;
  return cachedJson(key, CACHE_TTL_SECONDS, async () => {
    const payload = await hithinkGet<unknown>(
      "/api/a-share/corporate-actions/adjustment-factors",
      { thscode: hithinkCode(code), from, to },
    );
    return payload ? parseAdjustmentEvents(payload) : [];
  });
}

/**
 * What an ex day does to a position.
 *
 * The bonus shares are added to the position (the fraction of a share that
 * cannot be held is dropped - it is worth less than a cent), the cash
 * dividend goes to the account and the cost of the position drops with it.
 */
export function applyCorporateAction(
  position: { qty: number; avgCost: number },
  event: AdjustmentEvent,
): { dividendCash: number } {
  const bonusShares = Math.floor(position.qty * event.perShareBonus);
  const dividendCash = position.qty * event.dividendPerShare;
  const oldQty = position.qty;
  position.qty = oldQty + bonusShares;
  if (position.qty > 0) {
    position.avgCost = Math.max(
      0,
      (oldQty * position.avgCost - dividendCash) / position.qty,
    );
  }
  return { dividendCash };
}
