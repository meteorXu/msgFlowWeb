import assert from "node:assert/strict";
import test from "node:test";
import {
  assembleDigestFromRecords,
  buildChannelDigestRecords,
  type ChannelDigestRecord,
} from "@/lib/channel-digest";

function record(
  channel: string,
  points: string[],
  updatedAt = "2026-11-18T06:14:02.000Z",
): ChannelDigestRecord {
  return {
    channel,
    summary: `${channel}的基调`,
    points,
    confirmedIds: [`${channel}-c1`],
    noiseIds: [`${channel}-n1`],
    model: "MiniMax-M3.1-Flash",
    sourceCount: 1,
    updatedAt,
  };
}

test("每个频道的要点都在，频道一个都不少", () => {
  const digest = assembleDigestFromRecords("intraday", [
    record("BS小圈", ["4.40元低吸龙江交通"]),
    record("盘面说", ["早盘低吸科技ETF", "午后回落减仓"]),
  ]);
  assert.ok(digest);
  assert.equal(digest?.points.length, 3);
  assert.ok(digest?.points.includes("BS小圈｜4.40元低吸龙江交通"));
  assert.ok(digest?.points.includes("盘面说｜早盘低吸科技ETF"));
  assert.ok(digest?.points.includes("盘面说｜午后回落减仓"));
});

test("一个频道最多 5 条要点（模型给多少就显示多少）", () => {
  const digest = assembleDigestFromRecords("intraday", [
    record("甲", ["1", "2", "3", "4", "5", "6", "7"]),
  ]);
  assert.equal(digest?.points.length, 5);
  assert.ok(digest?.points.includes("甲｜5"));
  assert.ok(!digest?.points.includes("甲｜6"));
});

test("没有记录就是没有汇总", () => {
  assert.equal(assembleDigestFromRecords("intraday", []), null);
});

test("标题优先用给定的，否则用要点最多的频道的基调", () => {
  const records = [
    record("甲", ["一"]),
    record("乙", ["一", "二", "三"]),
  ];
  assert.equal(assembleDigestFromRecords("intraday", records)?.headline, "乙的基调");
  assert.equal(
    assembleDigestFromRecords("intraday", records, { headline: "整体基调" })?.headline,
    "整体基调",
  );
});

test("confirmed / noise 的 id 去重", () => {
  const a = record("甲", ["一"]);
  const b = { ...record("乙", ["二"]), confirmedIds: ["甲-c1"], noiseIds: [] };
  const digest = assembleDigestFromRecords("intraday", [a, b]);
  assert.deepEqual(digest?.confirmedIds, ["甲-c1"]);
  assert.deepEqual(digest?.noiseIds, ["甲-n1"]);
});

test("更新时间取最近的一条", () => {
  const digest = assembleDigestFromRecords("intraday", [
    record("甲", ["一"], "2026-11-17T03:00:58.000Z"),
    record("乙", ["二"], "2026-11-18T06:14:02.000Z"),
  ]);
  assert.equal(digest?.updatedAt, "2026-11-18T06:14:02.000Z");
});

test("sourceCount sums each channel's actual input count", () => {
  const digest = assembleDigestFromRecords("intraday", [
    record("A", ["one"]),
    { ...record("B", ["two"]), sourceCount: 3 },
  ]);
  assert.equal(digest?.sourceCount, 4);
});

test("missing sourceCount is unknown, not zero", () => {
  const legacy = { ...record("A", ["one"]) };
  delete legacy.sourceCount;
  assert.equal(assembleDigestFromRecords("intraday", [legacy])?.sourceCount, null);
});test("an archive backfill record keeps the count of its own channel", () => {
  // 归档回填自己拼记录时漏了 sourceCount，页面就显示「汇总 0 条」。
  const records = buildChannelDigestRecords(
    [
      {
        channelId: "ch_a",
        channel: "A",
        summary: "A 的基调",
        points: ["a1"],
        confirmedIds: [],
        noiseIds: [],
        model: "MiniMax-M3.1-Flash",
        sourceCount: 7,
      },
      {
        channelId: "ch_b",
        channel: "B",
        summary: "B 的基调",
        points: ["b1"],
        confirmedIds: [],
        noiseIds: [],
        model: "MiniMax-M3.1-Flash",
        sourceCount: 3,
      },
    ],
    "2026-12-17T04:00:00.000Z",
    "2026-12-17",
  );
  assert.deepEqual(records.map((r) => r.sourceCount), [7, 3]);
  assert.equal(records[0].sessionDate, "2026-12-17");
  assert.equal(assembleDigestFromRecords("intraday", records)?.sourceCount, 10);
});
