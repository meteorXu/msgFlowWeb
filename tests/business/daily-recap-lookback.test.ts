import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DailyRecapReportView } from "@/components/daily-recap-report";
import { parseDailyRecapKey } from "@/lib/daily-recap";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/**
 * The lookback of the recap: the days that have a report, and the order of
 * the sections.
 */
test("the key of a stored report carries the day", () => {
  assert.equal(parseDailyRecapKey("daily_recap_20261216"), "2026-12-16");
  assert.equal(parseDailyRecapKey("daily_recap_20260101"), "2026-01-01");
  // Anything else is not a report of a day.
  assert.equal(parseDailyRecapKey("daily_recap_2026121"), null);
  assert.equal(parseDailyRecapKey("daily_recap_20261316"), null);
  assert.equal(parseDailyRecapKey("other_setting_20261216"), null);
});

test("the views of the KOL sit next to the board of the simulation", () => {
  const data = {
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
      brokenLimitUp: null, sealRate: null, temperature: null, advanceRatio: null,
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
    dragonTiger: [
      {
        code: "002467",
        name: "二六三",
        changePct: 10.08,
        netValue: 156000000,
        limitReason: null,
        rangeDays: 1,
        orgNetValue: null,
      },
    ],
    hotMoneySeats: [],
    kolInsights: [
      { channel: "震哥", viewpoint: "今天没卖", tone: "偏多", mentions: 3 },
    ],
    limitUpGroups: [],
    maxLimitHeight: 0,
    ladderNote: "",
    tomorrowFocus: { indexEmotion: [], mainline: [], position: [] },
  } as unknown as DailyRecapReport;

  const html = renderToStaticMarkup(
    React.createElement(DailyRecapReportView, {
      data,
      leaderboard: {
        tradingDate: "2026-12-16",
        totalChannels: 1,
        rows: [
          {
            rank: 1,
            channelId: "ch-a",
            name: "震哥",
            icon: null,
            dayPnl: 100,
            monthPnl: 100,
            cumPnl: 100,
            totalValue: 100,
            positionCount: 1,
            trades: 1,
            buys: 1,
            sells: 0,
          },
        ],
      },
    }),
  );

  const dragon = html.indexOf("龙虎榜");
  const kol = html.indexOf("大V观点");
  const paper = html.indexOf("实盘龙虎榜");

  // 竞价风向标已经挪到盘中交易，复盘里不该再出现
  assert.equal(html.indexOf("竞价风向标"), -1, "the auction still renders in the recap");
  assert.ok(dragon > 0, "the dragon tiger list is missing");
  assert.ok(kol > dragon, "the views of the KOL come after the market facts");
  assert.ok(paper > kol, "the board of the simulation comes right after the views of the KOL");
  // 编号必须与顺序一致：只查先后会漏掉重复的 12
  assert.match(html, /13<\/span>大V观点/);
  assert.match(html, /14<\/span>实盘龙虎榜/);
  assert.match(html, /12<\/span>龙虎榜/);
  assert.doesNotMatch(html, /群内观点/);
});
