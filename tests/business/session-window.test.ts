import assert from "node:assert/strict";
import test from "node:test";
import {
  beijingDateLabel,
  beijingTimeLabel,
  digestCoversWindow,
  inIntradayWindow,
  inPlanWindow,
  intradayDigestStarted,
  intradayWindowFrom,
  intradayWindowForTradingDate,
  nextIntradayDigestRunLabel,
  nextPlanDigestRunLabel,
  planWindowStartFrom,
} from "@/lib/session-window";
import { planSessionWindowEnd } from "@/lib/plan-messages";
import {
  emptyIntradaySession,
  isSameIntradaySession,
} from "@/lib/intraday-session-view";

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
  assert.equal(window.start.toISOString(), "2026-11-09T01:25:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T02:30:00.000Z");
});

test("09:24 is still the prior session; 09:25 starts the current intraday window", () => {
  const before = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 9, 9, 24));
  assert.equal(before.isToday, false);
  assert.equal(before.start.toISOString(), "2026-11-06T01:25:00.000Z");
  assert.equal(before.end.toISOString(), "2026-11-06T07:00:00.000Z");

  const at = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 9, 9, 25));
  assert.equal(at.isToday, true);
  assert.equal(at.start.toISOString(), "2026-11-09T01:25:00.000Z");
  assert.equal(at.end.toISOString(), "2026-11-09T01:25:00.000Z");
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
  assert.equal(window.start.toISOString(), "2026-11-06T01:25:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-06T07:00:00.000Z");
});

test("on a holiday the intraday window shows the last closed session", () => {
  // 11-10 休市 → 展示 11-09 那一场
  const window = intradayWindowFrom(TRADING_DAYS, bj(2026, 11, 10, 10, 0));
  assert.equal(window.isToday, false);
  assert.equal(window.start.toISOString(), "2026-11-09T01:25:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T07:00:00.000Z");
});

test("a historical trading date uses 09:25 through 15:00", () => {
  const window = intradayWindowForTradingDate("2026-11-09");
  assert.equal(window.start.toISOString(), "2026-11-09T01:25:00.000Z");
  assert.equal(window.end.toISOString(), "2026-11-09T07:00:00.000Z");
});

test("the two LLM summary windows do not overlap", () => {
  // 09:00 前是盘前计划的时间，盘中交易的不该在这时候工作
  for (const hour of [0, 3, 7, 8]) {
    const at = bj(2026, 11, 9, hour);
    assert.equal(inPlanWindow(at), true, `${hour} 点应该是盘前计划时段`);
    assert.equal(inIntradayWindow(at), false, `${hour} 点不该是盘中交易时段`);
  }
  // 09:30 之前，盘前计划的窗口还开着（汇总要跑到 09:30 才收口）
  for (const hour of [9]) {
    const at = bj(2026, 11, 9, hour);
    assert.equal(inPlanWindow(at), true, `${hour} 点盘前计划窗口应该还开着`);
  }
  // 09:30 之后是盘中交易的时间，盘前计划的不该在这时候工作
  for (const hour of [10, 11, 14]) {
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

test("09:30 那分钟的盘前汇总必须跑：cron 在 09:30:01 触发，窗口得算进去", () => {
  const at = (h: number, m: number) => bj(2026, 11, 9, h, m);
  const atSec = (h: number, m: number, s: number) =>
    new Date(Date.UTC(2026, 10, 9, h - 8, m, s));
  // cron 实际触发时刻是 09:30:01 —— 之前 `hour < 9.5` 把它判成窗口外，
  // 那轮汇总每工作日都返回 outside_window 空转
  assert.equal(inPlanWindow(atSec(9, 30, 1)), true, "09:30:01 仍在盘前窗口");
  assert.equal(inPlanWindow(atSec(9, 30, 59)), true, "09:30:59 仍在盘前窗口");
  assert.equal(inPlanWindow(at(9, 30)), true, "09:30 整点仍在盘前窗口");
  assert.equal(inPlanWindow(at(9, 31)), false, "09:31 已交给盘中");
  assert.equal(inPlanWindow(at(9, 15)), true, "集合竞价期间仍是盘前");
});

test("beijing labels do not drift across the day boundary", () => {
  // 2026-11-09 23:30 北京 = 15:30 UTC，仍然是 11-09
  assert.equal(beijingDateLabel(bj(2026, 11, 9, 23, 30)), "2026-11-09");
  assert.equal(beijingTimeLabel(bj(2026, 11, 9, 23, 30)), "23:30");
  // 2026-11-10 00:30 北京 = 16:30 UTC，已经翻到 11-10
  assert.equal(beijingDateLabel(bj(2026, 11, 10, 0, 30)), "2026-11-10");
  assert.equal(beijingTimeLabel(bj(2026, 11, 10, 0, 30)), "00:30");
});

test("汇总是不是当前这一场的，看生成时间有没有落在窗口开始之后", () => {
  // 窗口：上一场收盘 → 现在
  const windowStart = "2026-11-19T07:00:00.000Z"; // 北京 15:00
  // 凌晨 0 点那轮汇总 —— 是下一场的，窗口开始之后
  assert.equal(
    digestCoversWindow("2026-11-19T16:05:00.000Z", windowStart),
    true,
  );
  // 早上 8 点那轮 —— 是刚收完那一场的，落在窗口开始之前
  assert.equal(
    digestCoversWindow("2026-11-19T00:00:00.000Z", windowStart),
    false,
  );
});

test("下一次盘前汇总的触发时间：08:00 / 09:30 / 凌晨 0 点", () => {
  const at = (iso: string) => nextPlanDigestRunLabel(new Date(iso));
  // 和 cron 的 0 0 * * * / 0 8 * * * / 30 9 * * * 对齐：一天三次，逐档递进。
  assert.equal(at("2026-11-19T23:30:00.000Z"), "08:00"); // 北京 11-20 07:30（8 点那轮还没跑）
  assert.equal(at("2026-11-19T23:59:00.000Z"), "08:00"); // 北京 11-20 07:59（差一分钟）
  assert.equal(at("2026-11-19T16:00:00.000Z"), "08:00"); // 北京 11-20 00:00（刚跑过 0 点）
  assert.equal(at("2026-11-19T00:00:00.000Z"), "09:30"); // 北京 11-19 08:00（刚跑过 8 点）
  assert.equal(at("2026-11-19T01:00:00.000Z"), "09:30"); // 北京 09:00（尚未到 9:30）
  assert.equal(at("2026-11-19T01:30:00.000Z"), "00:00"); // 北京 09:30（刚跑过）
  assert.equal(at("2026-11-19T08:00:00.000Z"), "00:00"); // 北京 16:00
  assert.equal(at("2026-11-19T00:30:00.000Z"), "09:30"); // 北京 08:30
  assert.equal(at("2026-11-19T07:00:00.000Z"), "00:00"); // 北京 15:00（收盘后）
});

test("下一次盘中汇总的触发时间和 cron 的显式调度一致", () => {
  const at = (iso: string) => nextIntradayDigestRunLabel(new Date(iso));
  assert.equal(at("2026-11-19T00:35:00.000Z"), "09:30"); // 北京 08:35
  assert.equal(at("2026-11-19T01:30:00.000Z"), "10:00"); // 北京 09:30（刚跑过）
  assert.equal(at("2026-11-19T01:45:00.000Z"), "10:00"); // 北京 09:45
  assert.equal(at("2026-11-19T02:00:00.000Z"), "10:30"); // 北京 10:00（刚跑过）
  assert.equal(at("2026-11-19T02:20:00.000Z"), "10:30"); // 北京 10:20
  assert.equal(at("2026-11-19T02:30:00.000Z"), "11:00"); // 北京 10:30（刚跑过）
  assert.equal(at("2026-11-19T03:30:00.000Z"), "13:30"); // 北京 11:30（刚跑过）
  assert.equal(at("2026-11-19T04:20:00.000Z"), "13:30"); // 北京 12:20
  assert.equal(at("2026-11-19T05:10:00.000Z"), "13:30"); // 北京 13:10
  assert.equal(at("2026-11-19T05:30:00.000Z"), "14:30"); // 北京 13:30（刚跑过）
  assert.equal(at("2026-11-19T06:40:00.000Z"), "下一交易日 09:30"); // 北京 14:40，当天已跑完
});

test("盘前计划的材料窗口延到这一场收盘", () => {
  // 09:14 发的「昨晚思路」属于当天这一场（窗口到开盘就截断了）→ 要能收进来
  const duringSession = planSessionWindowEnd(new Date("2026-11-19T01:00:00.000Z")); // 北京 09:00
  assert.equal(duringSession.toISOString(), "2026-11-19T07:00:00.000Z"); // 北京 15:00
  // 收盘后：窗口终点本来就是「现在」，不能被截短
  const afterClose = planSessionWindowEnd(new Date("2026-11-19T14:00:00.000Z")); // 北京 22:00
  assert.equal(afterClose.toISOString(), "2026-11-19T14:00:00.000Z");
  // 开盘前：同样延到当天收盘
  const beforeOpen = planSessionWindowEnd(new Date("2026-11-18T21:00:00.000Z")); // 北京 11-19 05:00
  assert.equal(beforeOpen.toISOString(), "2026-11-19T07:00:00.000Z"); // 北京 11-19 15:00
});

test("盘中汇总在 09:30 之前没有内容（集合竞价不生成汇总）", () => {
  // 09:00 开盘、09:30 才第一次汇总 —— 中间这半小时是集合竞价。
  // 这段时间库里可能还留着上一场收盘时写的那份汇总，
  // 页面直接读它就会把昨天的内容当成今天的显示出来。
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 9, 0)), false, "09:00 不该有盘中汇总");
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 9, 29)), false, "09:29 不该有盘中汇总");
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 9, 30)), true, "09:30 是第一次汇总");
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 9, 31)), true, "09:31 在汇总时段内");
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 14, 59)), true, "14:59 仍在汇总时段内");
  assert.equal(inIntradayWindow(bj(2026, 11, 9, 15, 0)), false, "15:00 收盘后不再汇总");
});

test("页面用的开盘闸门和汇总时段是同一条边界", () => {
  assert.equal(intradayDigestStarted(bj(2026, 11, 9, 8, 59)), false);
  assert.equal(intradayDigestStarted(bj(2026, 11, 9, 9, 0)), false);
  assert.equal(intradayDigestStarted(bj(2026, 11, 9, 9, 29)), false);
  assert.equal(intradayDigestStarted(bj(2026, 11, 9, 9, 30)), true);
  // 收盘之后闸门仍然是「开」的 —— 那天的推文还该能看，
  // 只是 outsideSession 会把页面切成下一场。
  assert.equal(intradayDigestStarted(bj(2026, 11, 9, 20, 0)), true);
});

test("开盘前轮询不能把上一交易日的信号接到今天的场次上", () => {
  const empty = emptyIntradaySession(
    "2026-12-15",
    bj(2026, 12, 15, 9, 25),
    bj(2026, 12, 15, 15, 0),
  );
  assert.equal(empty.date, "2026-12-15");
  assert.equal(empty.isToday, false);
  assert.equal(empty.totalSignals, 0);
  assert.equal(empty.channels.length, 0);

  assert.equal(
    isSameIntradaySession("2026-12-15", { date: "2026-12-14" }),
    false,
  );
  assert.equal(
    isSameIntradaySession("2026-12-15", { date: "2026-12-15" }),
    true,
  );
});
