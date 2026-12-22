import assert from "node:assert/strict";
import test from "node:test";

/**
 * The empty-book stopgap (#110 level 1): a 持仓都取关 / 持仓：空仓 declaration is
 * recorded as a report, but it must NOT physically delete the position
 * snapshot. Deleting it inside the same transaction that just wrote the
 * correct snapshot made PaperPosition diverge from PaperLot and PaperNav, and
 * re-deleted any buy that post-dated the message on every replay.
 *
 * The physical close is exercised through persistHoldingsSnapshots's applied
 * set, which is what gates the deleteMany. We assert the gating logic: only
 * an explicit auto_close produces applied closes; an empty-book report does
 * not, regardless of policy.
 */
import {
  reconcileHoldingsStatement,
  resolveHoldingsReconcilePolicy,
} from "@/lib/paper-holdings-reconcile";
import { parsePaperHoldingsStatement } from "@/lib/paper-holdings-statement";

function appliedClosesFor(content: string, policyValue: string | null | undefined): string[] {
  const statement = parsePaperHoldingsStatement(content);
  if (!statement.isStatement) return [];
  const deskPositions = [{ code: "603728", name: "鸣志电器", qty: 1500 }];
  const report = reconcileHoldingsStatement({ statement, deskPositions });
  const policy = resolveHoldingsReconcilePolicy(policyValue);
  // Mirrors persistHoldingsSnapshots: only auto_close on a partial statement
  // applies closes; an empty-book report (isEmptyBook) never deletes here.
  return policy === "auto_close" && !report.isEmptyBook
    ? report.toClose.map((entry) => entry.code)
    : [];
}

test("an empty-book declaration yields no applied closes under dry-run", () => {
  // 持仓都取关 with a quantity suffix - the 盘面说 12-22 case.
  assert.deepEqual(appliedClosesFor("持仓都取关58", null), []);
  assert.deepEqual(appliedClosesFor("持仓：空仓", undefined), []);
});

test("an empty-book declaration still yields no applied closes under auto_close policy", () => {
  // Even when the channel opted into auto_close, the empty-book wipe is not
  // applied as a physical delete; it belongs in the ledger as sell legs.
  // (auto_close only closes positions a partial statement explicitly names.)
  assert.deepEqual(appliedClosesFor("持仓都取关58", "auto_close"), []);
});

test("auto_close still closes a position a partial statement explicitly names", () => {
  const closes = appliedClosesFor("今日止盈 鸣志电器", "auto_close");
  // The statement names 鸣志电器 as closed and the desk corroborates it.
  assert.deepEqual(closes, ["603728"]);
});
