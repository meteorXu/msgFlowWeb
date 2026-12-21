import type { PaperHoldingsStatement } from "@/lib/paper-holdings-statement";

/**
 * Reconcile the paper book against a KOL's declared holding statement.
 *
 * The first-principles rule: a statement is evidence, not a trade. The desk
 * never silently rewrites the book, because a KOL's 持仓总结 may describe only
 * one of several accounts. The default policy is dry-run: produce a visible
 * divergence report and let the operator decide. Auto-closing a position
 * happens only for a name the desk can corroborate (it holds that code) AND
 * the statement explicitly says was closed.
 */

export type ReconciliationAction =
  | "close" // the KOL says this was closed; the desk holds it -> close (or flag)
  | "diverge_missing" // the desk holds a code the statement omits -> flag, keep
  | "diverge_extra" // the statement holds a code the desk lacks -> flag only
  | "match"; // the desk and the statement agree

export interface ReconciliationEntry {
  code: string;
  name: string;
  action: ReconciliationAction;
  /** Shares the desk currently holds (0 for names the desk lacks). */
  deskQty: number;
  note: string;
}

export interface HoldingsReconciliation {
  entries: ReconciliationEntry[];
  /** Codes the desk would close under an auto policy. */
  toClose: ReconciliationEntry[];
  /** Codes the desk holds but the statement omits. */
  divergeMissing: ReconciliationEntry[];
  /** Codes the statement holds but the desk lacks. */
  divergeExtra: ReconciliationEntry[];
  /** Names the statement could not resolve (surfaced, never acted on). */
  unresolvedNames: string[];
  matches: number;
  isEmptyBook: boolean;
}

export interface DeskPositionInput {
  code: string;
  name: string;
  qty: number;
}

/**
 * Build the divergence report. Pure: no I/O, so the policy can be tested
 * against any book without touching the database.
 */
export function reconcileHoldingsStatement(params: {
  statement: PaperHoldingsStatement;
  deskPositions: readonly DeskPositionInput[];
}): HoldingsReconciliation {
  const { statement, deskPositions } = params;
  const deskByCode = new Map(deskPositions.map((p) => [p.code, p]));
  const declaredHoldCodes = new Set(statement.holdings.map((h) => h.code));
  const declaredCloseCodes = new Set(statement.closed.map((h) => h.code));

  const entries: ReconciliationEntry[] = [];
  const toClose: ReconciliationEntry[] = [];
  const divergeMissing: ReconciliationEntry[] = [];
  const divergeExtra: ReconciliationEntry[] = [];
  let matches = 0;

  // Names the KOL says were closed: only corroborated ones can act.
  for (const closed of statement.closed) {
    const desk = deskByCode.get(closed.code);
    const entry: ReconciliationEntry = {
      code: closed.code,
      name: closed.name,
      action: desk ? "close" : "diverge_extra",
      deskQty: desk?.qty ?? 0,
      note: desk
        ? "KOL declared this closed; the desk holds it and can corroborate"
        : "KOL declared this closed but the desk holds none; nothing to close",
    };
    entries.push(entry);
    if (desk) toClose.push(entry);
    else divergeExtra.push(entry);
  }

  // Names the KOL says they still hold.
  for (const held of statement.holdings) {
    if (declaredCloseCodes.has(held.code)) continue;
    const desk = deskByCode.get(held.code);
    if (desk) {
      matches += 1;
      entries.push({
        code: held.code,
        name: held.name,
        action: "match",
        deskQty: desk.qty,
        note: "desk and statement agree",
      });
    } else {
      const entry: ReconciliationEntry = {
        code: held.code,
        name: held.name,
        action: "diverge_extra",
        deskQty: 0,
        note: "statement holds this but the desk lacks it; the desk never buys on a statement",
      };
      entries.push(entry);
      divergeExtra.push(entry);
    }
  }

  // Codes the desk holds that the statement neither holds nor closes.
  for (const desk of deskPositions) {
    if (declaredHoldCodes.has(desk.code) || declaredCloseCodes.has(desk.code)) continue;
    const entry: ReconciliationEntry = {
      code: desk.code,
      name: desk.name,
      action: "diverge_missing",
      deskQty: desk.qty,
      note: "desk holds this but the statement omits it; kept, may be a different account",
    };
    entries.push(entry);
    divergeMissing.push(entry);
  }

  // A pure empty-book declaration (持仓：空仓, no closed block) is an
  // unambiguous full-liquidation directive: the KOL says they hold nothing,
  // so every desk position must close at the current price regardless of the
  // channel policy. This is not a partial reconciliation - it is the KOL
  // saying "I am flat", which has no diverge_missing reading.
  const isEmptyBook =
    statement.isStatement &&
    statement.holdings.length === 0 &&
    statement.closed.length === 0;
  if (isEmptyBook) {
    for (const entry of entries) {
      if (entry.action === "diverge_missing") {
        entry.action = "close";
        entry.note =
          "empty-book declaration (持仓：空仓): close every desk position at the current price";
        toClose.push(entry);
        divergeMissing.splice(divergeMissing.indexOf(entry), 1);
      }
    }
  }

  return {
    entries,
    toClose,
    divergeMissing,
    divergeExtra,
    unresolvedNames: statement.unresolvedNames,
    matches,
    isEmptyBook,
  };
}

/** How a channel reconciles a declared snapshot. Default: report only. */
export type HoldingsReconcilePolicy = "dry_run" | "auto_close";

export function resolveHoldingsReconcilePolicy(
  value: string | null | undefined,
): HoldingsReconcilePolicy {
  return value === "auto_close" ? "auto_close" : "dry_run";
}
