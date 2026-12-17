import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DailyRecapReportView } from "@/components/daily-recap-report";
import { AuctionBenchmarkList } from "@/components/auction-benchmark-list";
import { buildMarketFactSheet } from "@/lib/daily-recap-prompt";
import type { DailyRecapReport } from "@/lib/daily-recap-types";
import type { MarketSnapshot } from "@/lib/market-data";

/**
 * The recap ends with the facts of the official service: the dragon tiger
 * list and the seats that moved the day. The auction wind vane lives on the
 * intraday page, where it is a fact of the opening session.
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
    dragonTiger: [],
    hotMoneySeats: [],
    limitUpGroups: [],
    maxLimitHeight: 0,
    ladderNote: "",
    tomorrowFocus: { indexEmotion: [], mainline: [], position: [] },
  } as unknown as DailyRecapReport;
}

test("the recap shows the dragon tiger list and the seats of the day", () => {
  const data = emptyReport();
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

  // The auction is a fact of the opening session, not of the after-close report.
  assert.doesNotMatch(html, /竞价风向标/);
  assert.match(html, /龙虎榜/);
  assert.match(html, /二六三/);
  assert.match(html, /深南东路/);
  assert.match(html, /浙大网新/);
});

test("the section names the source of the data", () => {
  // The service asks for the source to be attributed wherever its data is
  // used, so the attribution sits with the data and not only in the note.
  const data = emptyReport();
  data.dragonTiger = [
    {
      code: "002467",
      name: "\u4e8c\u516d\u4e09",
      changePct: 10.08,
      netValue: 156000000,
      limitReason: null,
      rangeDays: 1,
      orgNetValue: null,
    },
  ];

  const html = renderToStaticMarkup(React.createElement(DailyRecapReportView, { data }));

  assert.equal((html.match(/\u6570\u636e\u6765\u6e90\uff1a\u540c\u82b1\u987a\u91d1\u878d\u6570\u636e/g) ?? []).length, 1);
});

test("the money of the seats is written in the unit it deserves", () => {
  // The seats move tens of millions, not billions: a value that rounds to
  // "0亿" says nothing, so below one hundred million the unit is 万.
  const data = emptyReport();
  data.dragonTiger = [
    {
      code: "002467",
      name: "\u4e8c\u516d\u4e09",
      changePct: 10.08,
      netValue: 36400000,
      limitReason: null,
      rangeDays: 1,
      orgNetValue: null,
    },
    {
      code: "000158",
      name: "\u5e38\u5c71\u5317\u660e",
      changePct: -10.02,
      netValue: -364000000,
      limitReason: null,
      rangeDays: 1,
      orgNetValue: null,
    },
  ];
  data.hotMoneySeats = [
    {
      name: "\u6df1\u5357\u4e1c\u8def",
      netValue: 256000000,
      stocks: [],
    },
  ];

  const html = renderToStaticMarkup(React.createElement(DailyRecapReportView, { data }));

  assert.match(html, /3,640\u4e07/);
  assert.match(html, /-3\.64\u4ebf/);
  assert.match(html, /2\.56\u4ebf/);
  // The old unit rounded the smaller value to nothing.
  assert.doesNotMatch(html, />0\u4ebf</);
});

test("the fact sheet tells the model to attribute the data it uses", () => {
  const snapshot = {
    tradingDay: "2026-12-16",
    indices: [],
    marketTurnover: null,
    breadth: {
      up: null, down: null, flat: null, total: null, limitUp: null, limitDown: null,
      brokenLimitUp: null, sealRate: null, temperature: null, advanceRatio: null,
    },
    activeSectors: [],
    weakSectors: [],
    limitUpGroups: [],
    maxLimitHeight: 0,
    mainInflowTop: [],
    turnoverTop: [],
    sources: ["hithink:dragon_tiger"],
    degraded: false,
    dragonTiger: [
      {
        code: "002467",
        name: "\u4e8c\u516d\u4e09",
        changePct: 10.08,
        netValue: 156000000,
        netRate: 0.1,
        buyValue: 200000000,
        sellValue: 44000000,
        limitReason: "\u7f51\u7edc\u5b89\u5168",
        rangeDays: 1,
        orgNetValue: null,
        hotMoneyNetValue: null,
      },
    ],
    hotMoneySeats: [
      { name: "\u6df1\u5357\u4e1c\u8def", netValue: 256000000, stocks: [] },
    ],
  } as unknown as MarketSnapshot;

  const sheet = buildMarketFactSheet(snapshot);

  assert.match(sheet, /\u6765\u6e90:\u540c\u82b1\u987a\u91d1\u878d\u6570\u636e/);
  assert.equal((sheet.match(/\u6765\u6e90:\u540c\u82b1\u987a\u91d1\u878d\u6570\u636e/g) ?? []).length, 2);
});

test("without the facts the sections are not rendered", () => {
  const html = renderToStaticMarkup(
    React.createElement(DailyRecapReportView, { data: emptyReport() }),
  );

  assert.doesNotMatch(html, /竞价风向标/);
  assert.doesNotMatch(html, /龙虎榜/);
});

test("the intraday auction list renders the rows and their source", () => {
  const html = renderToStaticMarkup(
    React.createElement(AuctionBenchmarkList, {
      rows: [
        { code: "600171", name: "\u4e0a\u6d77\u8d1d\u5cad", auctionPct: 1.33, tags: ["\u6a21\u62df\u82af\u7247"] },
        { code: "000158", name: "\u5e38\u5c71\u5317\u660e", auctionPct: -2.5, tags: [] },
      ],
    }),
  );

  assert.match(html, /\u4e0a\u6d77\u8d1d\u5cad/);
  assert.match(html, /\u6a21\u62df\u82af\u7247/);
  assert.match(html, /\+1\.33%/);
  assert.match(html, /-2\.50%/);

  const empty = renderToStaticMarkup(
    React.createElement(AuctionBenchmarkList, { rows: [] }),
  );
  assert.match(empty, /\u4eca\u65e5\u65e0\u7ade\u4ef7\u98ce\u5411\u6807\u6570\u636e/);
});
