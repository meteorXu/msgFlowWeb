import assert from "node:assert/strict";
import test from "node:test";
import {
  mapDashboardRecentMessage,
  normalizeDashboardRecentLimit,
} from "@/lib/dashboard-recent";

test("normalizeDashboardRecentLimit clamps and defaults invalid values", () => {
  assert.equal(normalizeDashboardRecentLimit(null), 5);
  assert.equal(normalizeDashboardRecentLimit("0"), 1);
  assert.equal(normalizeDashboardRecentLimit("12"), 12);
  assert.equal(normalizeDashboardRecentLimit("999"), 20);
  assert.equal(normalizeDashboardRecentLimit("bad"), 5);
});

test("mapDashboardRecentMessage shapes channel and first image payload", () => {
  assert.deepEqual(mapDashboardRecentMessage({
    id: "m1",
    content: "hello",
    createdAt: new Date("2026-06-20T01:02:03Z"),
    channelId: "c1",
    channelName: "Channel",
    channelIcon: null,
    imageKey: "img1",
    ocrText: "ocr",
  }), {
    id: "m1",
    content: "hello",
    createdAt: "2026-06-20T01:02:03.000Z",
    channelId: "c1",
    channel: {
      id: "c1",
      name: "Channel",
      icon: null,
    },
    firstImage: {
      imageKey: "img1",
      ocrText: "ocr",
    },
  });

  assert.equal(mapDashboardRecentMessage({
    id: "m2",
    content: "text",
    createdAt: new Date("2026-06-20T01:02:03Z"),
    channelId: "c1",
    channelName: "Channel",
    channelIcon: null,
    imageKey: null,
    ocrText: null,
  }).firstImage, null);
});
