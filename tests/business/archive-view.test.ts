import assert from "node:assert/strict";
import test from "node:test";
import { loadArchivedOrLive, shouldPollLive } from "@/lib/archive-view";

test("没有指定日期就取实时数据", async () => {
  const lookup = await loadArchivedOrLive(
    null,
    true,
    async () => "archived",
    async () => "live",
  );
  assert.equal(lookup.source, "live");
  assert.equal(lookup.payload, "live");
});

test("指定的就是今天，也取实时数据", async () => {
  const lookup = await loadArchivedOrLive(
    "2026-11-18",
    true,
    async () => "archived",
    async () => "live",
  );
  assert.equal(lookup.source, "live");
  assert.equal(lookup.payload, "live");
});

test("历史日期读归档", async () => {
  const lookup = await loadArchivedOrLive(
    "2026-11-13",
    false,
    async () => "archived",
    async () => "live",
  );
  assert.equal(lookup.source, "archived");
  assert.equal(lookup.payload, "archived");
});

test("历史日期没有归档时，不许回退实时数据", async () => {
  // 这是回看坏掉的根因：查不到就静默退回实时数据，
  // 于是用户选哪天看到的都是别的日期的内容。
  const lookup = await loadArchivedOrLive(
    "2026-11-14",
    false,
    async () => null,
    async () => "live",
  );
  assert.equal(lookup.source, "missing");
  assert.equal(lookup.payload, null);
});

test("历史模式不轮询实时数据", () => {
  // 归档是死的，轮询只会把当天的内容塞进历史页面
  assert.equal(shouldPollLive(true, true), false);
  assert.equal(shouldPollLive(false, true), true);
  assert.equal(shouldPollLive(false, false), false);
});
