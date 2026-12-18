import assert from "node:assert/strict";
import test from "node:test";
import { parsePaperHoldingsStatement } from "@/lib/paper-holdings-statement";
import {
  reconcileHoldingsStatement,
  resolveHoldingsReconcilePolicy,
} from "@/lib/paper-holdings-reconcile";

test("parses a 持仓总结 / 今日止盈 statement", () => {
  const stmt = parsePaperHoldingsStatement(
    "【持仓总结】二六三、常山北明、西安饮食 / 【今日止盈】精锻科技、康力源",
  );
  assert.equal(stmt.isStatement, true);
  assert.deepEqual(
    stmt.holdings.map((h) => h.code).sort(),
    ["000158", "002467", "000721"].sort(),
  );
  assert.deepEqual(
    stmt.closed.map((c) => c.code).sort(),
    ["300258", "301287"].sort(),
  );
});

test("an ordinary message is not a statement", () => {
  assert.equal(parsePaperHoldingsStatement("买入贵州茅台").isStatement, false);
  assert.equal(parsePaperHoldingsStatement("今天涨停了").isStatement, false);
});

test("ambiguous names stay unresolved, never guessed", () => {
  const stmt = parsePaperHoldingsStatement("【持仓总结】常山");
  assert.equal(stmt.isStatement, true);
  assert.equal(stmt.holdings.length, 0);
  assert.ok(stmt.unresolvedNames.includes("常山"));
});

test("dry-run reconcile reports divergence without rewriting the book", () => {
  const stmt = parsePaperHoldingsStatement(
    "【持仓总结】二六三、常山北明 / 【今日止盈】康力源",
  );
  const report = reconcileHoldingsStatement({
    statement: stmt,
    deskPositions: [
      { code: "002467", name: "二六三", qty: 900 },
      { code: "301287", name: "康力源", qty: 8700 },
      { code: "002281", name: "光迅科技", qty: 900 }, // desk holds, statement omits
    ],
  });
  // Corroborated close: desk holds 康力源 and the KOL says it was closed.
  assert.deepEqual(report.toClose.map((e) => e.code), ["301287"]);
  // Desk holding omitted from the statement is flagged, kept.
  assert.deepEqual(report.divergeMissing.map((e) => e.code), ["002281"]);
  // Statement holding the desk lacks is flagged, never bought.
  assert.deepEqual(report.divergeExtra.map((e) => e.code), ["000158"]);
  assert.equal(report.matches, 1); // 二六三 agrees
});

test("a statement close the desk cannot corroborate is flagged, not closed", () => {
  const stmt = parsePaperHoldingsStatement("【今日止盈】康力源");
  const report = reconcileHoldingsStatement({
    statement: stmt,
    deskPositions: [],
  });
  assert.equal(report.toClose.length, 0);
  assert.deepEqual(report.divergeExtra.map((e) => e.code), ["301287"]);
});

test("policy defaults to dry_run unless explicitly auto_close", () => {
  assert.equal(resolveHoldingsReconcilePolicy(null), "dry_run");
  assert.equal(resolveHoldingsReconcilePolicy("auto_close"), "auto_close");
  assert.equal(resolveHoldingsReconcilePolicy("anything"), "dry_run");
});
