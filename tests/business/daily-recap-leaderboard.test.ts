import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DailyRecapReportView } from "@/components/daily-recap-report";
import type { DailyRecapReport } from "@/lib/daily-recap-types";
import type { PaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";

/**
 * The recap ends with the leaderboard of the simulation: the channels that
 * traded that day, ranked by the profit of that day.
 */
function emptyReport(): DailyRecapReport {
  return {
    date: "2026-12-16",
    weekday: "周二",
    title: "盘后复盘",
    subtitle: "",
    badges: [],
    conclusions: [],
    sentiment: { score: 50, label: "平缓", headline: "", detail: "" },
    indices: [],
    marketTurnover: null,
    turnoverDeltaText: null,
    breadth: {
      up: null, down: null, flat: null, limitUp: null, limitDown: null,
      brokenLimitUp: null, sealRate: null, advanceRatio: null, upDownRatio: null,
    },
    sentimentHistory: [],
    sentimentHistoryNote: "",
    strongLine: { title: "", bullets: [], stocks: [] },
    weakLine: { title: "", bullets: [], stocks: [] },
    longShort: { support: [], constraint: [], risk: [] },
    activeSectors: [],
    weakSectors: [],
    sentimentStrength: {
      advanceRatio: null, sealRate: null, maxHeight: 0, maxHeightStock: null, upDownRatio: null,
    },
    mainInflowTop: [],
    turnoverTop: [],
    limitUpGroups: [],
    maxLimitHeight: 0,
    ladderNote: "",
    tomorrowFocus: { indexEmotion: [], mainline: [], position: [] },
  } as unknown as DailyRecapReport;
}

const board: PaperDailyLeaderboard = {
  tradingDate: "2026-12-16",
  totalChannels: 3,
  rows: [
    {
      rank: 1,
      channelId: "ch-a",
      name: "震哥",
      icon: null,
      dayPnl: 14982.55,
      monthPnl: 3200.55,
      cumPnl: 10021.64,
      totalValue: 114982.55,
      positionCount: 12,
      trades: 8,
      buys: 8,
      sells: 0,
    },
    {
      rank: 2,
      channelId: "ch-b",
      name: "苏三",
      icon: null,
      dayPnl: -1200,
      monthPnl: -1500,
      cumPnl: -99048.25,
      totalValue: 98799.75,
      positionCount: 13,
      trades: 2,
      buys: 1,
      sells: 1,
    },
  ],
};

function render(leaderboard?: PaperDailyLeaderboard | null) {
  return renderToStaticMarkup(
    React.createElement(DailyRecapReportView, { data: emptyReport(), leaderboard }),
  );
}

test("the recap ends with the leaderboard of the simulation", () => {
  const html = render(board);

  assert.match(html, /实盘龙虎榜/);
  assert.match(html, /震哥/);
  assert.match(html, /苏三/);
  // The profit of the day, the profit of the month and the cumulative profit
  // are on the board; the trade count and the buy/sell split are not.
  assert.match(html, /14,982\.55/);
  assert.match(html, /3,200\.55/);
  assert.match(html, /-1,200\.00/);
  assert.match(html, /当月盈亏/);
  assert.doesNotMatch(html, /8买\/0卖/);
  assert.doesNotMatch(html, /成交<\/th>/);
});

test("without a board the section is not rendered at all", () => {
  const html = render(null);

  assert.doesNotMatch(html, /实盘龙虎榜/);
});
