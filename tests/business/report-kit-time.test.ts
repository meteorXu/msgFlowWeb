import assert from "node:assert/strict";
import test from "node:test";
import { beijingDateTime, beijingHm, beijingStamp } from "@/components/report-kit";

test("空/坏时间戳不能把页面炸掉", () => {
  // 2026-11-19：不在交易时段时窗口是空的，
  // new Date("").toISOString() 抛 RangeError，整页 500。
  for (const bad of ["", "   ", "not-a-date", "null", "undefined"]) {
    assert.equal(beijingDateTime(bad), "—", bad);
    assert.equal(beijingStamp(bad), "—", bad);
    assert.equal(beijingHm(bad), "—", bad);
  }
});

test("正常时间戳照旧按北京时间显示", () => {
  assert.equal(beijingStamp("2026-11-19T01:31:36.000Z"), "2026-11-19 09:31");
  assert.equal(beijingDateTime("2026-11-19T01:31:36.000Z"), "11/19 09:31");
  assert.equal(beijingHm("2026-11-19T01:31:36.000Z"), "09:31");
});
