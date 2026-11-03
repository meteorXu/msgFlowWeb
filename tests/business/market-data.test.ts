import assert from "node:assert/strict";
import test from "node:test";
import { computeSealRate } from "@/lib/market-data";

/**
 * 封板率的单位契约。
 *
 * 背景:这个值一度以百分数(58.5)存进 MarketSnapshot.breadth,
 * 而渲染层按比率再乘 100 —— 页面上出现 "5850%"。修复前采集侧把
 * failed_limit_up 硬编码成 0,存进去的值恒为 100,页面上是 "10000%"。
 *
 * 契约:computeSealRate 返回 0-1 的比率,渲染层乘 100。
 * 这里锁住上下界,避免单位再漂移。
 */

test("computeSealRate returns a 0-1 ratio", () => {
  const rate = computeSealRate(48, 34);
  assert.ok(rate !== null);
  assert.ok(Math.abs(rate - 48 / 82) < 1e-12);
  // 渲染层乘 100 之后应该是 58.5%
  assert.ok(Math.abs(rate * 100 - 58.5) < 0.05);
});

test("computeSealRate never exceeds 1 and is never negative", () => {
  for (const [up, broken] of [[10, 0], [1, 99], [0, 5], [100, 1]] as const) {
    const rate = computeSealRate(up, broken);
    assert.ok(rate !== null);
    assert.ok(rate >= 0 && rate <= 1, `rate ${rate} out of range for ${up}/${broken}`);
    // 渲染层会乘 100,所以显示值必须落在 0-100
    assert.ok(rate * 100 <= 100);
  }
});

test("computeSealRate is null when there were no attempts", () => {
  assert.equal(computeSealRate(0, 0), null);
});

test("computeSealRate is 1 when nothing broke the board", () => {
  assert.equal(computeSealRate(7, 0), 1);
});
