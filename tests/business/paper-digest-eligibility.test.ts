import assert from "node:assert/strict";
import test from "node:test";
import {
  parsePaperDigestRecord,
  resolvePaperDigestCoverage,
  type PaperDigestLayers,
  type PaperChannelDigestRecord,
} from "@/lib/paper-digest-eligibility";

function record(overrides: Partial<PaperChannelDigestRecord> = {}): PaperChannelDigestRecord {
  return {
    channelId: "ch-1",
    channel: "盘面说",
    sessionDate: "2026-12-18",
    confirmedIds: ["msg-confirmed"],
    noiseIds: ["msg-noise"],
    ...overrides,
  };
}

function layersWith(
  live: PaperChannelDigestRecord[] = [],
  archived: Array<{ sessionDate: string; records: PaperChannelDigestRecord[] }> = [],
): PaperDigestLayers {
  const layers: PaperDigestLayers = {
    liveByChannelId: new Map(),
    liveByName: new Map(),
    archived: new Map(),
  };
  for (const item of live) {
    layers.liveByName.set(item.channel, item);
    if (item.channelId) layers.liveByChannelId.set(item.channelId, item);
  }
  for (const { sessionDate, records } of archived) {
    layers.archived.set(sessionDate, {
      byChannelId: new Map(
        records.filter((r) => r.channelId).map((r) => [r.channelId as string, r]),
      ),
      byName: new Map(records.map((r) => [r.channel, r])),
    });
  }
  return layers;
}

test("parsePaperDigestRecord 拒绝畸形记录而不是当成未复核", () => {
  assert.equal(parsePaperDigestRecord("not json"), null);
  assert.equal(parsePaperDigestRecord("{}"), null);
  assert.equal(
    parsePaperDigestRecord(JSON.stringify({ channel: "x", confirmedIds: "a", noiseIds: [] })),
    null,
  );
  assert.equal(
    parsePaperDigestRecord(JSON.stringify({ channel: "x", confirmedIds: [1], noiseIds: [] })),
    null,
  );
  const valid = parsePaperDigestRecord(
    JSON.stringify({
      channel: "盘面说",
      channelId: "ch-1",
      sessionDate: "2026-12-18",
      confirmedIds: ["a"],
      noiseIds: ["b"],
    }),
  );
  assert.deepEqual(valid, {
    channelId: "ch-1",
    channel: "盘面说",
    sessionDate: "2026-12-18",
    confirmedIds: ["a"],
    noiseIds: ["b"],
  });
});

test("live 记录只在它自己的 sessionDate 内生效", () => {
  const layers = layersWith([record()]);
  const today = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "盘面说",
    publishedAt: new Date("2026-12-18T02:00:00Z"),
    logicalId: "msg-confirmed",
  });
  assert.equal(today.verdict, "confirmed");
  assert.equal(today.sessionDate, "2026-12-18");

  // 同一份 live 记录绝不能为下一场确认或否决。
  const tomorrow = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "盘面说",
    publishedAt: new Date("2026-12-19T02:00:00Z"),
    logicalId: "msg-confirmed",
  });
  assert.equal(tomorrow.verdict, "no_digest");
});

test("频道改名后按稳定 channelId 命中归档记录", () => {
  const layers = layersWith(
    [],
    [{ sessionDate: "2026-12-18", records: [record({ channel: "旧名字" })] }],
  );
  const verdict = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "新名字",
    publishedAt: new Date("2026-12-18T02:00:00Z"),
    logicalId: "msg-noise",
  });
  assert.equal(verdict.verdict, "noise");
});

test("缺少 channelId 的旧归档记录允许按频道名兼容", () => {
  const legacy = record({ channelId: null, channel: "财经安妮" });
  const layers = layersWith(
    [],
    [{ sessionDate: "2026-12-17", records: [legacy] }],
  );
  const verdict = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-9",
    channelName: "财经安妮",
    publishedAt: new Date("2026-12-17T02:00:00Z"),
    logicalId: "msg-confirmed",
  });
  assert.equal(verdict.verdict, "confirmed");
});

test("有 channelId 的记录绝不退化为按名字匹配别的频道", () => {
  const layers = layersWith(
    [],
    [{ sessionDate: "2026-12-18", records: [record({ channelId: "ch-other", channel: "同名频道" })] }],
  );
  const verdict = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "同名频道",
    publishedAt: new Date("2026-12-18T02:00:00Z"),
    logicalId: "msg-confirmed",
  });
  assert.equal(verdict.verdict, "no_digest");
});

test("缺少发布时间返回 no_digest 且不带 sessionDate", () => {
  const layers = layersWith([record()]);
  const verdict = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "盘面说",
    publishedAt: null,
    logicalId: "msg-confirmed",
  });
  assert.equal(verdict.verdict, "no_digest");
  assert.equal(verdict.sessionDate, "");
});

test("live 记录错位时用同日归档兜底", () => {
  const layers = layersWith(
    [record({ sessionDate: "2026-12-19" })],
    [{ sessionDate: "2026-12-18", records: [record()] }],
  );
  const verdict = resolvePaperDigestCoverage({
    layers,
    channelId: "ch-1",
    channelName: "盘面说",
    publishedAt: new Date("2026-12-18T02:00:00Z"),
    logicalId: "msg-confirmed",
  });
  assert.equal(verdict.verdict, "confirmed");
});
