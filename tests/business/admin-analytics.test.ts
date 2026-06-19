import assert from "node:assert/strict";
import test from "node:test";
import {
  analyticsLifecycleStage,
  safeParseAnalyticsMeta,
} from "@/lib/admin-analytics";

const since = new Date("2026-06-01T00:00:00Z");

test("analyticsLifecycleStage classifies high-intent users first", () => {
  assert.equal(analyticsLifecycleStage({
    firstSeenAt: new Date("2026-05-01T00:00:00Z"),
    totalDurMs: 31 * 60_000,
    visitCount: 1,
    actionCount: 0,
    activeDays: 1,
    since,
  }), "deep");

  assert.equal(analyticsLifecycleStage({
    firstSeenAt: new Date("2026-05-01T00:00:00Z"),
    totalDurMs: 0,
    visitCount: 3,
    actionCount: 5,
    activeDays: 1,
    since,
  }), "engaged");
});

test("analyticsLifecycleStage separates new from returning users", () => {
  assert.equal(analyticsLifecycleStage({
    firstSeenAt: new Date("2026-06-02T00:00:00Z"),
    totalDurMs: 0,
    visitCount: 1,
    actionCount: 0,
    activeDays: 1,
    since,
  }), "new");

  assert.equal(analyticsLifecycleStage({
    firstSeenAt: new Date("2026-05-30T00:00:00Z"),
    totalDurMs: 0,
    visitCount: 1,
    actionCount: 0,
    activeDays: 1,
    since,
  }), "returning");
});

test("safeParseAnalyticsMeta returns null for invalid metadata", () => {
  assert.deepEqual(safeParseAnalyticsMeta("{\"name\":\"open_channel\"}"), { name: "open_channel" });
  assert.equal(safeParseAnalyticsMeta("{bad json"), null);
});
