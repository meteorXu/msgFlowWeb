import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DailyRecapReportView } from "@/components/daily-recap-report";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/**
 * The recap ends with the facts of the official service: the stocks that
 * were strong at the call auction and the seats that moved the day.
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
    auctionBenchmark: [],
    dragonTiger: [],
    hotMoneySeats: [],
    limitUpGroups: [],
    maxLimitHeight: 0,
    ladderNote: "",
    tomorrowFocus: { indexEmotion: [], mainline: [], position: [] },
  } as unknown as DailyRecapReport;
}

test("the recap shows the auction benchmark and the seats of the day", () => {
  const data = emptyReport();
  data.auctionBenchmark = [
    { code: "600171", name: "上海贝岭", auctionPct: 1.33, tags: ["模拟芯片"] },
  ];
  data.dragonTiger = [
    {
      code: "002467",
      name: "二六三",
      changePct: 10.08,
      netValue: 156000000,
      limitReason: "网络安全",
      rangeDays: 1,
      orgNetValue: null,
    },
  ];
  data.hotMoneySeats = [
    {
      name: "深南东路",
      netValue: 256000000,
      stocks: [{ code: "600797", name: "浙大网新", netValue: 120000000 }],
    },
  ];

  const html = renderToStaticMarkup(React.createElement(DailyRecapReportView, { data }));

  assert.match(html, /竞价风向标/);
  assert.match(html, /上海贝岭/);
  assert.match(html, /龙虎榜/);
  assert.match(html, /二六三/);
  assert.match(html, /深南东路/);
  assert.match(html, /浙大网新/);
});

test("without the facts the sections are not rendered", () => {
  const html = renderToStaticMarkup(
    React.createElement(DailyRecapReportView, { data: emptyReport() }),
  );

  assert.doesNotMatch(html, /竞价风向标/);
  assert.doesNotMatch(html, /龙虎榜/);
});
