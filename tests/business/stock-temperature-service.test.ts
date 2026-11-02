import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPushedStockTemperatureSnapshot,
  buildStockTemperatureSnapshot,
} from "@/lib/stock-temperature-service";

test("buildStockTemperatureSnapshot stamps source and Beijing snapshot date", () => {
  const snapshot = buildStockTemperatureSnapshot({
    upCount: 1,
    downCount: 2,
    flatCount: 3,
    temperature: 55,
    changePercent: -1,
    marketMedian: -0.2,
    averageChangePercent: -0.1,
    strongUpCount: 4,
    strongDownCount: 5,
    shortTermScore: 60,
    limitUp: 6,
    limitUpNonST: 7,
    limitDown: 8,
    limitDownNonST: 9,
    touchedLimitUp: 10,
    failedLimitUp: 11,
    sealRate: 61,
    failRate: 39,
    previousLimitUp: {
      count: 0,
      available: false,
      averageChangePercent: null,
      redCount: 0,
      greenCount: 0,
      limitUpAgain: 0,
    },
    limitUpStocks: [],
    buckets: {
      ge20: 0, ge15: 0, ge10: 0, ge5: 0, gt0: 0, eq0: 0,
      lt0: 0, leNeg5: 0, leNeg10: 0, leNeg15: 0, leNeg20: 0,
    },
  }, "sina", new Date("2026-06-20T01:02:03Z"));

  assert.equal(snapshot.source, "sina");
  assert.equal(snapshot.snapshotDate, "2026-06-20");
  assert.equal(snapshot.updatedAt, "2026-06-20T01:02:03.000Z");
});

test("buildPushedStockTemperatureSnapshot normalizes optional crawler fields once", () => {
  const snapshot = buildPushedStockTemperatureSnapshot({
    temperature: 48.5,
    source: "crawler",
    marketMedian: -0.8,
    averageChangePercent: -0.3,
    limitUpStocks: [{ code: "000001" }],
    buckets: { gt0: 10 },
  }, new Date("2026-06-19T18:00:00Z"));

  assert.deepEqual(snapshot, {
    upCount: 0,
    downCount: 0,
    flatCount: 0,
    temperature: 48.5,
    changePercent: 0,
    source: "crawler",
    limitUp: 0,
    limitUpNonST: 0,
    limitDown: 0,
    limitDownNonST: 0,
    marketMedian: -0.8,
    averageChangePercent: -0.3,
    strongUpCount: 0,
    strongDownCount: 0,
    shortTermScore: null,
    touchedLimitUp: 0,
    failedLimitUp: 0,
    sealRate: null,
    failRate: null,
    previousLimitUp: null,
    limitUpStocks: [{ code: "000001" }],
    buckets: { gt0: 10 },
    snapshotDate: "2026-06-20",
    updatedAt: "2026-06-19T18:00:00.000Z",
  });
});

test("buildPushedStockTemperatureSnapshot rejects missing numeric temperature", () => {
  assert.equal(buildPushedStockTemperatureSnapshot({ temperature: "48" }), null);
});
