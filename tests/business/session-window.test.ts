import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingDateLabel,
  beijingTimeLabel,
  intradayWindow,
  planWindowStartUtc,
} from "@/lib/session-window";

/** 北京时间 yyyy-mm-dd hh:mm 对应的 UTC 时刻。 */
function bj(year: number, month: number, day: number, hour: number, minute = 0): Date {
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, 0));
}

test("the plan window starts at the last close", () => {
  // 11-09 22:16 → 上一个收盘点是 11-09 15:00 北京
  const now = bj(2026, 11, 9, 22, 16);
  assert.equal(planWindowStartUtc(now).toISOString(), "2026-11-09T07:00:00.000Z");
});

test("before the close the plan window starts at the previous session's close", () => {
  // 11-10 08:00 → 起点是 11-09 15:00
  const now = bj(2026, 11, 10, 8, 0);
  assert.equal(planWindowStartUtc(now).toISOString(), "2026-11-09T07:00:00.000Z");
});

test("the plan window skips the weekend", () => {
  // 11-09 是周一。早上 08:00 还没到当天的收盘点，起点是**上一个**交易日的
  // 收盘 —— 也就是上周五 11-06 15:00，这样周五晚上发出来的周一计划才在窗口里。
  assert.equal(
    planWindowStartUtc(bj(2026, 11, 9, 8, 0)).toISOString(),
    "2026-11-06T07:00:00.000Z",
  );
  // 11-10 周二早上 → 起点是 11-09 15:00
  assert.equal(
    planWindowStartUtc(bj(2026, 11, 10, 8, 0)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
  // 11-09 周一收盘之后 → 起点就是 11-09 15:00
  assert.equal(
    planWindowStartUtc(bj(2026, 11, 9, 22, 16)).toISOString(),
    "2026-11-09T07:00:00.000Z",
  );
  // 11-14 周六 → 起点回到周五 11-13 15:00
  assert.equal(
    planWindowStartUtc(bj(2026, 11, 14, 10, 0)).toISOString(),
    "2026-11-13T07:00:00.000Z",
  );
  // 11-16 周一早上 → 起点是上周五 11-13 15:00
  assert.equal(
    planWindowStartUtc(bj(2026, 11, 16, 8, 0)).toISOString(),
    "2026-11-13T07:00:00.000Z",
  );
});

test("the intraday window is today's session once the market opens", () => {
  const now = bj(2026, 11, 10, 10, 30);
  const window = intradayWindow(now);
  assert.equal(window.isToday, true);
  assert.equal(window.start.toISOString(), "2026-11-10T01:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-10T02:30:00.000Z");
});

test("after the close the intraday window stops at 15:00", () => {
  const now = bj(2026, 11, 10, 18, 0);
  const window = intradayWindow(now);
  assert.equal(window.end.toISOString(), "2026-11-10T07:00:00.000Z");
});

test("before the open the intraday window shows the previous session", () => {
  const now = bj(2026, 11, 10, 8, 0);
  const window = intradayWindow(now);
  assert.equal(window.isToday, false);
  assert.equal(window.start.toISOString(), "2026-11-09T01:00:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T07:00:00.000Z");
});

test("beijing labels do not drift across the day boundary", () => {
  // 2026-11-09 23:30 北京 = 15:30 UTC，仍然是 11-09
  assert.equal(beijingDateLabel(bj(2026, 11, 9, 23, 30)), "2026-11-09");
  assert.equal(beijingTimeLabel(bj(2026, 11, 9, 23, 30)), "23:30");
  // 2026-11-10 00:30 北京 = 16:30 UTC，已经翻到 11-10
  assert.equal(beijingDateLabel(bj(2026, 11, 10, 0, 30)), "2026-11-10");
  assert.equal(beijingTimeLabel(bj(2026, 11, 10, 0, 30)), "00:30");
});
