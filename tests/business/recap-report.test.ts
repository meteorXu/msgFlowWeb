import assert from "node:assert/strict";
import test from "node:test";

import { filterKolInsightsByChannels } from "@/lib/recap-report";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/**
 * 复盘页改成服务端渲染后，读取与订阅过滤收敛到 lib/recap-report。
 * 这条路径原先完全没有覆盖，而它现在决定首屏有没有内容。
 */

function makeReport(overrides: Partial<DailyRecapReport> = {}): DailyRecapReport {
  return {
    date: "2026-01-02",
    weekday: "周五",
    title: "盘后复盘",
    subtitle: "",
    badges: [],
    conclusions: [],
    sentiment: { label: "偏强", score: 60, summary: "", text: "" },
    indices: [],
    marketTurnover: null,
    turnoverDeltaText: null,
    breadth: {
      up: 1, down: 2, flat: 3, total: 6, limitUp: 0, limitDown: 0,
      brokenLimitUp: 0, sealRate: 0, advanceRatio: 0, upDownRatio: 0,
    },
    sentimentHistory: [],
    sentimentHistoryNote: "",
    strongLine: { name: "", count: null, changePct: null },
    weakLine: { name: "", count: null, changePct: null },
    longShort: { longCount: 0, shortCount: 0, longShortRatio: null },
    activeSectors: [],
    weakSectors: [],
    sentimentStrength: {},
    mainInflowTop: [],
    turnoverTop: [],
    limitUpGroups: [],
    kolInsights: [],
    messageCount: 0,
    ...overrides,
  } as DailyRecapReport;
}

test("KOL insights are limited to the channels the user subscribed to", () => {
  const filtered = filterKolInsightsByChannels(
    makeReport({
      kolInsights: [
        { channel: "订阅频道", viewpoint: "看多", tone: "positive", mentions: 1 },
        { channel: "未订阅频道", viewpoint: "看空", tone: "negative", mentions: 1 },
      ],
    }),
    new Set(["订阅频道"]),
  );

  assert.equal(filtered.kolInsights?.length, 1);
  assert.equal(filtered.kolInsights?.[0]?.channel, "订阅频道");
});

test("a user without subscriptions gets no KOL insights but keeps the market facts", () => {
  const filtered = filterKolInsightsByChannels(
    makeReport({
      mainInflowTop: [
        {
          rank: 1, name: "中际旭创", code: "300308",
          close: 1, changePct: 1, mainNetInflow: 1, turnover: 1,
        },
      ],
      kolInsights: [
        { channel: "某频道", viewpoint: "看多", tone: "positive", mentions: 1 },
      ],
    }),
    new Set(),
  );

  assert.equal(filtered.kolInsights?.length, 0);
  // 行情事实不受订阅影响
  assert.equal(filtered.mainInflowTop.length, 1);
});

test("filtering does not mutate the source report", () => {
  const source = makeReport({
    kolInsights: [
      { channel: "订阅频道", viewpoint: "看多", tone: "positive", mentions: 1 },
      { channel: "未订阅频道", viewpoint: "看空", tone: "negative", mentions: 1 },
    ],
  });
  const before = source.kolInsights?.length;

  filterKolInsightsByChannels(source, new Set(["订阅频道"]));

  assert.equal(source.kolInsights?.length, before);
});
