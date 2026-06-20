import assert from "node:assert/strict";
import test from "node:test";
import {
  averageDuration,
  normalizeUserAnalyticsDays,
} from "@/lib/admin-user-analytics-service";

test("normalizeUserAnalyticsDays clamps the report window", () => {
  assert.equal(normalizeUserAnalyticsDays(null), 7);
  assert.equal(normalizeUserAnalyticsDays("0"), 1);
  assert.equal(normalizeUserAnalyticsDays("30"), 30);
  assert.equal(normalizeUserAnalyticsDays("999"), 90);
});

test("averageDuration rounds only when samples exist", () => {
  assert.equal(averageDuration(BigInt(1000), BigInt(0)), 0);
  assert.equal(averageDuration(BigInt(1000), BigInt(3)), 333);
  assert.equal(averageDuration(null, BigInt(2)), 0);
});
