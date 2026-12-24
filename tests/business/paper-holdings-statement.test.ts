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


test("a pure empty-book declaration closes every desk position regardless of policy", () => {
  const statement = {
    isStatement: true,
    holdings: [],
    closed: [],
    unresolvedNames: [],
  };
  const deskPositions = [
    { code: "000721", name: "西安饮食", qty: 5700 },
    { code: "002467", name: "二六三", qty: 4467 },
  ];
  const report = reconcileHoldingsStatement({ statement, deskPositions });
  assert.equal(report.isEmptyBook, true);
  assert.equal(report.toClose.length, 2);
  assert.deepEqual(
    report.toClose.map((e) => e.code).sort(),
    ["000721", "002467"],
  );
  assert.equal(report.divergeMissing.length, 0);
});

test("a partial statement does not trigger the empty-book close", () => {
  const statement = {
    isStatement: true,
    holdings: [{ code: "000721", name: "西安饮食", pinyin: "XAYS" }],
    closed: [],
    unresolvedNames: [],
  };
  const deskPositions = [
    { code: "000721", name: "西安饮食", qty: 5700 },
    { code: "002467", name: "二六三", qty: 4467 },
  ];
  const report = reconcileHoldingsStatement({ statement, deskPositions });
  assert.equal(report.isEmptyBook, false);
  assert.equal(report.toClose.length, 0);
});


test("持仓都取关 / 持仓全部取关 / 全部取关 is an empty-book close, 神州信息取关 is not", () => {
  for (const text of ["持仓都取关58", "持仓全部取关", "全部取关"]) {
    const stmt = parsePaperHoldingsStatement(text);
    assert.equal(stmt.isStatement, true, text);
    assert.equal(stmt.holdings.length, 0, text);
    assert.equal(stmt.closed.length, 0, text);
  }
  // A single-stock 取关 is not a holdings statement; it is a plain sell.
  const single = parsePaperHoldingsStatement("神州信息取关");
  assert.equal(single.isStatement, false);
});

test("parses 财经安妮 structured 持仓 / 今日止盈 sections and strips the 20% suffix", () => {
  const text =
    "👑 全英格尔 12-18 10:30 今天这个20cm的负反馈主要来自康力源了。我们下午再看看思特奇今天还是明天低吸另外一笔，盘前+昨晚都跟大家说过思特奇是竞价一笔低吸一笔的节奏，竞价不能一笔买满了  【持仓】思特奇、一半二六三、常山北明 【今日止盈】西安饮食20%-止盈  二六三减仓后利润垫在30%左右，大家悉知。常山北明今天不要跌破开盘价还算今天止跌。";
  const stmt = parsePaperHoldingsStatement(text);
  assert.equal(stmt.isStatement, true);
  assert.deepEqual(stmt.holdings.map((h) => h.code).sort(), ["002467", "000158", "300608"].sort());
  assert.deepEqual(stmt.closed.map((h) => h.code), ["000721"]);
  assert.deepEqual(stmt.unresolvedNames, []);
});
