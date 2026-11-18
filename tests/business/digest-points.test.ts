import assert from "node:assert/strict";
import test from "node:test";
import { buildDigestEntries, groupDigestPoints } from "@/lib/digest-points";

test("同一个频道只占一个序号，要点合成一段", () => {
  // 这是页面上「1.盘面说｜早盘低吸 2.盘面说｜买入华威技术」的根因
  const entries = buildDigestEntries([
    "盘面说｜早盘低吸某某",
    "盘面说｜买入华威技术",
  ]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].channel, "盘面说");
  assert.equal(entries[0].text, "早盘低吸某某；买入华威技术");
});

test("不同频道各占一个序号", () => {
  const entries = buildDigestEntries([
    "盘面说｜早盘低吸某某",
    "盘面说｜买入华威技术",
    "某某频道｜打板接力",
  ]);
  assert.equal(entries.length, 2);
  assert.deepEqual(
    entries.map((entry) => entry.channel),
    ["盘面说", "某某频道"],
  );
});

test("频道出现的先后顺序不变", () => {
  const entries = buildDigestEntries([
    "甲频道｜要点",
    "乙频道｜要点",
    "甲频道｜另一条",
  ]);
  assert.deepEqual(
    entries.map((entry) => entry.channel),
    ["甲频道", "乙频道"],
  );
});

test("没有频道前缀的要点归到整体", () => {
  const entries = buildDigestEntries(["整体基调偏谨慎", "盘面说｜低吸某某"]);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].channel, null);
  assert.equal(entries[0].text, "整体基调偏谨慎");
  assert.equal(entries[1].channel, "盘面说");
});

test("整体性的多条要点合成一条", () => {
  const entries = buildDigestEntries(["基调偏谨慎", "量能不足"]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].channel, null);
  assert.equal(entries[0].text, "基调偏谨慎；量能不足");
});

test("频道名太长（模型把正文写进去了）当普通要点处理", () => {
  const long = "x".repeat(30);
  const groups = groupDigestPoints([`${long}｜要点`]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].channel, null);
  assert.equal(groups[0].points[0], `${long}｜要点`);
});

test("空要点被丢掉", () => {
  assert.equal(buildDigestEntries(["", "   "]).length, 0);
});

test("没有要点时返回空数组", () => {
  assert.deepEqual(buildDigestEntries([]), []);
});
