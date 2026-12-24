import { findStocksInText, type StockHit } from "@/lib/stock-names";

/**
 * A KOL's declared holding statement, e.g.
 *   【持仓总结】二六三、常山北明、西安饮食 / 【今日止盈】精锻科技、康力源
 *
 * This is a snapshot of what the KOL says they hold, not a trade instruction.
 * The desk reconciles its book against it instead of only spawning sell
 * orders. The parser is deliberately conservative: it only reads names the
 * stock table can resolve to a unique code, and never invents a position.
 */

/** Marker that introduces a declared-holdings block. */
const HOLDINGS_MARKERS = [
  "持仓总结",
  "目前持仓",
  "当前持仓",
  "今日持仓",
  "持仓情况",
  "【持仓】",
  "持仓：",
  "持仓:",
] as const;

/** Marker that introduces a "sold today / taken profit" block. */
const CLOSED_MARKERS = [
  "今日止盈",
  "今日卖出",
  "今日清仓",
  "止盈：",
  "止盈:",
  "已止盈",
  "已卖出",
] as const;

export interface PaperHoldingsStatement {
  /** True when the text carries a recognizable holdings-statement marker. */
  isStatement: boolean;
  /** Resolved names the KOL says they currently hold. */
  holdings: StockHit[];
  /** Resolved names the KOL says they closed today. */
  closed: StockHit[];
  /** Names that could not be resolved to a unique code (kept for the report). */
  unresolvedNames: string[];
}

/** Split a holdings/closed list body into candidate names. */
function splitNames(body: string): string[] {
  return body
    .split(/[，,、；;／\/\s]+/)
    .map((name) =>
      name
        .replace(/[【】\[\]()（）]/g, "")
        // "西安饮食20%-止盈" carries a cumulative profit label; the name is
        // before it. Strip only a numeric-percent suffix, never arbitrary text.
        .replace(/\d+(?:\.\d+)?\s*%\s*[-—~～]?\s*(?:止盈|卖出|清仓|取关)?$/g, "")
        .trim(),
    )
    .filter((name) => name.length >= 2 && name.length <= 6);
}

/** Resolve each name, collecting unique hits and the names that stay unknown. */
function resolveNames(names: readonly string[]): {
  hits: StockHit[];
  unresolved: string[];
} {
  const hits: StockHit[] = [];
  const unresolved: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    // The stock table's resolver never guesses an ambiguous 2-char alias; it
    // returns null, which is exactly the safe outcome for reconciliation.
    const hit = findStocksInText(name)[0] ?? null;
    if (hit && !seen.has(hit.code)) {
      seen.add(hit.code);
      hits.push(hit);
    } else if (!hit) {
      unresolved.push(name);
    }
  }
  return { hits, unresolved };
}

/** Extract the body that follows a marker, up to the next block or a sentence/paired-space break. */
function bodyAfter(text: string, marker: string, stopMarkers: readonly string[]): string {
  const at = text.indexOf(marker);
  if (at < 0) return "";
  const body = text.slice(at + marker.length);
  let end = body.length;
  for (const stop of stopMarkers) {
    const stopAt = body.indexOf(stop);
    if (stopAt >= 0 && stopAt < end) end = stopAt;
  }
  // A bracket section in a long post ends at the next sentence or at the
  // author's paired-space separator. Without this, everything after
  // 【今日止盈】西安饮食20%-止盈 became "closed" prose.
  const sectionBreak = body.match(/[。；;\n\r]|\s{2,}/);
  if (sectionBreak?.index !== undefined) end = Math.min(end, sectionBreak.index);
  return body.slice(0, end);
}

/**
 * Parse a holdings statement. Returns isStatement=false for anything that is
 * not a declared snapshot, so the desk never reconciles an ordinary message.
 */
export function parsePaperHoldingsStatement(text: string): PaperHoldingsStatement {
  const empty: PaperHoldingsStatement = {
    isStatement: false,
    holdings: [],
    closed: [],
    unresolvedNames: [],
  };
  if (!text || !text.trim()) return empty;

  // "持仓/持仓都/全部持仓 + 取关/卖出/清仓" is an explicit empty-book close:
  // the KOL says all holdings are gone, so the whole desk liquidates. The
  // scope word (持仓/持仓都/全部持仓) already means every holding, so no
  // single stock name is required.
  const EMPTY_BOOK_RE =
    /(?:全部|持仓都|全部持仓|持仓)[^。；\n]{0,10}(?:取关|卖出|清仓|全部卖出|卖光|落袋)/;
  if (EMPTY_BOOK_RE.test(text)) {
    return {
      isStatement: true,
      holdings: [],
      closed: [],
      unresolvedNames: [],
    };
  }

  const holdingsMarker = HOLDINGS_MARKERS.find((marker) => text.includes(marker));
  const closedMarker = CLOSED_MARKERS.find((marker) => text.includes(marker));
  if (!holdingsMarker && !closedMarker) return empty;

  const allStops = [...HOLDINGS_MARKERS, ...CLOSED_MARKERS];
  const holdings = holdingsMarker
    ? resolveNames(splitNames(bodyAfter(text, holdingsMarker, allStops)))
    : { hits: [], unresolved: [] };
  const closed = closedMarker
    ? resolveNames(splitNames(bodyAfter(text, closedMarker, allStops)))
    : { hits: [], unresolved: [] };

  return {
    isStatement: true,
    holdings: holdings.hits,
    closed: closed.hits,
    unresolvedNames: [...holdings.unresolved, ...closed.unresolved],
  };
}
