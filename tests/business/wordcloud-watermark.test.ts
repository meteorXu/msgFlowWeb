import assert from "node:assert/strict";
import test from "node:test";
import { shouldRecomputeWordCloud } from "@/lib/wordcloud";

test("an unchanged corpus watermark skips the recompute", () => {
  // The hourly cron scans a rolling 24 hour window. When the watermark did not
  // move, the same messages are in the window and the cloud cannot differ.
  assert.equal(shouldRecomputeWordCloud("120:2026-12-15T10:00:00Z", "120:2026-12-15T10:00:00Z", true), false);
  assert.equal(shouldRecomputeWordCloud("120:2026-12-15T10:00:00Z", "121:2026-12-15T11:00:00Z", true), true);
  assert.equal(shouldRecomputeWordCloud(null, "121:2026-12-15T11:00:00Z", true), true);
  assert.equal(shouldRecomputeWordCloud("120:2026-12-15T10:00:00Z", null, true), false);
});

test("a missing cache is always recomputed", () => {
  assert.equal(shouldRecomputeWordCloud("120:2026-12-15T10:00:00Z", "120:2026-12-15T10:00:00Z", false), true);
});
