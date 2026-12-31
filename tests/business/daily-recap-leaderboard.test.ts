import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DailyRecapReportView } from "@/components/daily-recap-report";
import { PaperLeaderboard } from "@/components/paper-leaderboard";
import type { DailyRecapReport } from "@/lib/daily-recap-types";
import type { PaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";
import {
  DEFAULT_PAPER_LEADERBOARD_SORT,
  nextPaperLeaderboardSort,
  sortPaperLeaderboardRows,
} from "@/lib/paper-leaderboard-sort";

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
  assert.match(html, /href="\/content\/ch-a\?tab=performance"/);
  assert.match(html, /aria-sort="descending"/);
  assert.doesNotMatch(html, /8买\/0卖/);
  assert.doesNotMatch(html, /成交<\/th>/);
  // The approximation of the older fills is stated on the board itself.
  assert.match(html, /较早日期的成交因 1 分钟行情已过保留期，按当日收盘价近似。/);
});

test("the board states that older fills are approximated at the close of that day", () => {
  const html = renderToStaticMarkup(React.createElement(PaperLeaderboard, { board }));

  assert.match(html, /较早日期的成交因 1 分钟行情已过保留期，按当日收盘价近似。/);
});

test("the three profit columns can order the board without mutating it", () => {
  const original = board.rows.map((row) => row.channelId);

  assert.deepEqual(
    sortPaperLeaderboardRows(board.rows, "dayPnl", "desc").map((row) => row.channelId),
    ["ch-a", "ch-b"],
  );
  assert.deepEqual(
    sortPaperLeaderboardRows(board.rows, "monthPnl", "asc").map((row) => row.channelId),
    ["ch-b", "ch-a"],
  );
  assert.deepEqual(
    sortPaperLeaderboardRows(board.rows, "cumPnl", "desc").map((row) => row.channelId),
    ["ch-a", "ch-b"],
  );
  assert.deepEqual(board.rows.map((row) => row.channelId), original);
});

test("the first click on a column is descending, and a second click reverses it", () => {
  assert.equal(DEFAULT_PAPER_LEADERBOARD_SORT.key, "dayPnl");
  assert.equal(DEFAULT_PAPER_LEADERBOARD_SORT.direction, "desc");
  assert.deepEqual(nextPaperLeaderboardSort(DEFAULT_PAPER_LEADERBOARD_SORT, "monthPnl"), {
    key: "monthPnl",
    direction: "desc",
  });
  assert.deepEqual(nextPaperLeaderboardSort(DEFAULT_PAPER_LEADERBOARD_SORT, "dayPnl"), {
    key: "dayPnl",
    direction: "asc",
  });
});

test("carried-forward rows explain the date and cumulative footer uses cumulative wording", () => {
  const carried: PaperDailyLeaderboard = {
    tradingDate: "2026-12-23",
    totalChannels: 5,
    rows: [
      {
        rank: 1,
        channelId: "ch-b",
        name: "苏三",
        icon: null,
        dayPnl: 0,
        monthPnl: 900,
        cumPnl: 900,
        totalValue: 100900,
        positionCount: 2,
        trades: 0,
        buys: 0,
        sells: 0,
        listedFor: "holding",
        carriedForward: true,
      },
      {
        rank: 2,
        channelId: "ch-c",
        name: "来去由心",
        icon: null,
        dayPnl: 0,
        monthPnl: 100,
        cumPnl: 100,
        totalValue: 100100,
        positionCount: 0,
        trades: 0,
        buys: 0,
        sells: 0,
        listedFor: "history",
        carriedForward: true,
      },
    ],
  };
  const html = render(carried);

  assert.match(html, /使用最近净值，当日盈亏记 0/);
  assert.match(html, /使用最近净值，已清仓，按累计盈亏计入对比/);
  assert.match(html, /累计共有 5 个频道在模拟盘有成交，列出前 2 名。/);
});

test("the empty leaderboard uses the cumulative wording", () => {
  const html = renderToStaticMarkup(
    React.createElement(PaperLeaderboard, {
      board: { tradingDate: "2026-12-23", totalChannels: 0, rows: [] },
    }),
  );
  assert.match(html, /暂无在模拟盘成交过的频道/);
});

test("without a board the section is not rendered at all", () => {
  const html = render(null);

  assert.doesNotMatch(html, /实盘龙虎榜/);
});
