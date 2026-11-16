import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingDateLabel,
  beijingTimeLabel,
  inIntradayWindow,
  inPlanWindow,
  intradayWindowFrom,
  planWindowStartFrom,
} from "@/lib/session-window";

/** 北京时间 yyyy-mm-dd hh:mm 对应的 UTC 时刻。 */
function bj(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, 0));
}

/**
 * 真实交易日历的样本（取自东方财富指数日线）。
 * 里面刻意留了缺口：11-10 是周二但休市，11-11 才是下一个交易日 ——
 * 「只跳周末」的算法在这种情况下会算错。
 */
const TRADING_DAYS = [
  "2026-11-02",
  "2026-11-03",
  "2026-11-04",
  "2026-11-05",
  "2026-11-06",
  "2026-11-09",
  "2026-11-11",
  "2026-11-12",
];

test("the plan window starts at the last close", () => {
  // 11-09 22:16 → 起点是 11-09 15:00
  assert.equal(
    planWindowStartFrom(TRADING_DAYS, bj(2026, 11, 9, 22, 16)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
});

test("before the close the plan window starts at the previous session's close", () => {
  // 11-10 周二开盘前（11-10 休市）→ 起点仍然是 11-09 15:00
  assert.equal(
    planWindowStartFrom(TRADING_DAYS, bj(2026, 11, 10, 8, 0)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
});

test("a mid-week holiday does not move the window start", () => {
  // 11-11 周三开盘前 → 11-10 休市，所以起点还是 11-09 15:00。
  // 只按「跳周末」算的话这里会算成 11-10 15:00，把周一晚上发的计划整段漏掉。
  assert.equal(
    planWindowStartFrom(TRADING_DAYS, bj(2026, 11, 11, 8, 0)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
  // 11-12 周四开盘前 → 11-11 开过盘，起点是 11-11 15:00
  assert.equal(
    planWindowStartFrom(TRADING_DAYS, bj(2026, 11, 12, 8, 0)).toISOString(),
    "2026-11-11T07:00:00.000Z",
  );
});

test("without a calendar it falls back to skipping weekends", () => {
  // 11-09 是周一 → 起点是 11-09 15:00
  assert.equal(
    planWindowStartFrom([], bj(2026, 11, 9, 8, 0)).toISOString(),
    "2026-11-06T07:00:00.000Z",
  );
  assert.equal(
    planWindowStartFrom([], bj(2026, 11, 9, 22, 16)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
});

test("the intraday window is today's session once the market opens", () => {
  const window = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 9, 10, 30));
  assert.equal(window.isToday, true);
  assert.equal(window.start.toISOString(), "2026-11-09T01:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T02:30:00.000Z");
});

test("after the close the intraday window stops at 15:00", () => {
  assert.equal(
    intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 9, 18, 0)).end.toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
});

test("before the open the intraday window shows the previous session", () => {
  const window = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 9, 8, 0));
  assert.equal(window.isToday, false);
  assert.equal(window.start.toISOString(), "2026-11-06T01:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-06T07:00:00.000Z");
});

test("on a holiday the intraday window shows the last closed session", () => {
  // 11-10 休市 → 展示 11-09 那一场
  const window = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 10, 10, 0));
  assert.equal(window.isToday, false);
  assert.equal(window.start.toISOString(), "2026-11-09T01:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T07:00:00.000Z");
});

test("the two LLM summary windows do not overlap", () => {
  // 09:00 前是盘前计划的时间，盘中交易的不该在这时候工作
  for (const hour of [0, 3, 7, 8]) {
    const at = bj(2026, 11, 9, hour);
    assert.equal(inPlanWindow(at), true, `${hour} 点应该是盘前计划时段`);
    assert.equal(inIntradayWindow(at), false, `${hour} 点不该是盘中交易时段`);
  }
  // 09:00-15:00 是盘中交易的时间，盘前计划的不该在这时候工作
  for (const hour of [9, 11, 14]) {
    const at = bj(2026, 11, 9, hour);
    assert.equal(inIntradayWindow(at), true, `${hour} 点应该是盘中交易时段`);
    assert.equal(inPlanWindow(at), false, `${hour} 点不该是盘前计划时段`);
  }
  // 15:00 之后回到盘前计划时段（为下一场准备）
  for (const hour of [15, 18, 23]) {
    const at = bj(2026, 11, 9, hour);
    assert.equal(inPlanWindow(at), true, `${hour} 点应该是盘前计划时段`);
    assert.equal(inIntradayWindow(at), false, `${hour} 点不该是盘中交易时段`);
  }
});

test("beijing labels do not drift across the day boundary", () => {
  // 2026-11-09 23:30 北京 = 15:30 UTC，仍然是 11-09
  assert.equal(beijingDateLabel(bj(2026, 11, 9, 23, 30)), "2026-11-09");
  assert.equal(beijingTimeLabel(bj(2026, 11, 9, 23, 30)), "23:30");
  // 2026-11-10 00:30 北京 = 16:30 UTC，已经翻到 11-10
  assert.equal(beijingDateLabel(bj(2026, 11, 10, 0, 30)), "2026-11-10");
  assert.equal(beijingTimeLabel(bj(2026, 11, 10, 0, 30)), "00:30");
});
