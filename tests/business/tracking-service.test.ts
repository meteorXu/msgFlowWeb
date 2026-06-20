import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTrackingRows,
  normalizeTrackingDuration,
  parseTrackingUserAgent,
  sanitizeTrackingMeta,
  TRACK_MAX_DURATION_MS,
} from "@/lib/tracking-service";

test("parseTrackingUserAgent detects common device and browser families", () => {
  assert.deepEqual(parseTrackingUserAgent(null), {
    deviceType: "unknown",
    os: "unknown",
    browser: "unknown",
  });
  assert.deepEqual(parseTrackingUserAgent("Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120 Safari/537.36 Edg/120"), {
    deviceType: "pc",
    os: "windows",
    browser: "edge",
  });
  assert.deepEqual(parseTrackingUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit Version/17.0 Mobile Safari/604.1"), {
    deviceType: "ios",
    os: "ios",
    browser: "safari",
  });
});

test("normalizeTrackingDuration rounds, rejects invalid values, and caps at 24h", () => {
  assert.equal(normalizeTrackingDuration(12.6), 13);
  assert.equal(normalizeTrackingDuration(-1), null);
  assert.equal(normalizeTrackingDuration("12"), null);
  assert.equal(normalizeTrackingDuration(TRACK_MAX_DURATION_MS + 999), TRACK_MAX_DURATION_MS);
});

test("sanitizeTrackingMeta keeps only compact scalar values", () => {
  assert.deepEqual(sanitizeTrackingMeta({
    ok: "value",
    tooLongValue: "x".repeat(257),
    n: 1,
    b: true,
    nil: null,
    nested: { a: 1 },
    ["x".repeat(33)]: "drop",
  }), {
    ok: "value",
    n: 1,
    b: true,
    nil: null,
  });
});

test("buildTrackingRows filters invalid events and adds authoritative device metadata", () => {
  const rows = buildTrackingRows("u1", [
    {
      eventType: "page_view",
      path: "/dashboard",
      durationMs: 10.2,
      ts: 1710000000000,
      meta: { clientDevice: "stale", rank: 2, dur: 99 },
    },
    { eventType: "bad", path: "/dashboard" },
    { eventType: "action", path: "" },
    { eventType: "action", path: "/".repeat(257) },
  ], "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit Version/17 Safari/605.1");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].userId, "u1");
  assert.equal(rows[0].eventType, "page_view");
  assert.equal(rows[0].path, "/dashboard");
  assert.equal(rows[0].durationMs, 10);
  assert.deepEqual(JSON.parse(rows[0].meta ?? "{}"), {
    clientDevice: "stale",
    rank: 2,
    deviceType: "pc",
    os: "macos",
    browser: "safari",
    dur: 99,
    clientTs: 1710000000000,
  });
});
