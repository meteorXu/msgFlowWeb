import assert from "node:assert/strict";
import test from "node:test";
import { buildResearchSourceOverviewData } from "@/lib/research-sources";

test("buildResearchSourceOverviewData keeps all research channels and full per-channel stats", () => {
  const overview = buildResearchSourceOverviewData({
    channels: [
      { id: "c1", name: "机构信息", icon: null },
      { id: "c2", name: "坦途宏观", icon: null },
      { id: "c3", name: "调研组-bro哥", icon: null },
      { id: "c4", name: "黑火信息差", icon: null },
    ],
    recentChannelStats: [
      { channelId: "c1", _count: { _all: 1074 }, _max: { createdAt: new Date("2026-07-16T10:00:00.000Z") } },
      { channelId: "c2", _count: { _all: 5 }, _max: { createdAt: new Date("2026-07-15T05:19:01.000Z") } },
      { channelId: "c3", _count: { _all: 16 }, _max: { createdAt: new Date("2026-07-15T21:34:34.000Z") } },
      { channelId: "c4", _count: { _all: 6 }, _max: { createdAt: new Date("2026-07-15T18:42:42.000Z") } },
    ],
    recentLinks: [
      { url: "https://example.com/a.pdf" },
      { url: "https://example.com/audio.m4a?sign=1" },
    ],
    timelineMessages: [
      {
        id: "m1",
        channelId: "c1",
        content: "只保留时间线前 160 条时，低频频道也不能被统计成 0",
        createdAt: new Date("2026-07-16T10:00:00.000Z"),
        links: [],
      },
    ],
  });

  assert.deepEqual(overview.channels.map((channel) => channel.name), [
    "机构信息",
    "坦途宏观",
    "调研组-bro哥",
    "黑火信息差",
  ]);
  assert.equal(overview.channels.find((channel) => channel.name === "坦途宏观")?.recentMessageCount, 5);
  assert.equal(overview.channels.find((channel) => channel.name === "调研组-bro哥")?.recentMessageCount, 16);
  assert.equal(overview.channels.find((channel) => channel.name === "黑火信息差")?.recentMessageCount, 6);
  assert.equal(overview.stats.messageCount, 1101);
  assert.equal(overview.stats.linkCount, 2);
  assert.equal(overview.stats.audioLinkCount, 1);
  assert.equal(overview.stats.latestUpdateAt, "2026-07-16T10:00:00.000Z");
  assert.equal(overview.timeline.length, 1);
});
