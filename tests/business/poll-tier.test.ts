import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_TIER_THRESHOLDS,
  DEFAULT_POLL_TIER,
  LARK_RATE_LIMIT_PER_MINUTE,
  LARK_RATE_LIMIT_PER_SECOND,
  LEGACY_INTERVAL_KEY,
  MIN_INTERVAL_SECONDS,
  POLL_TIER_INTERVAL_KEYS,
  POLL_TIERS,
  SAFE_CALLS_PER_MINUTE,
  normalizePollTier,
  projectCallsPerMinute,
  resolvePollTierIntervals,
  suggestPollTier,
} from "@/lib/poll-tier";

test("normalizePollTier accepts the three known tiers, case-insensitively", () => {
  assert.equal(normalizePollTier("fast"), "fast");
  assert.equal(normalizePollTier("FAST"), "fast");
  assert.equal(normalizePollTier(" slow "), "slow");
  assert.equal(normalizePollTier("normal"), "normal");
});

test("normalizePollTier falls back to normal rather than dropping the channel", () => {
  // 档位写错不应该让频道停止采集 —— 最多是时效差一点。
  for (const bad of [null, undefined, "", "urgent", 42, {}, []]) {
    assert.equal(normalizePollTier(bad), DEFAULT_POLL_TIER);
  }
});

test("resolvePollTierIntervals prefers tier-specific values over the legacy global", () => {
  const resolved = resolvePollTierIntervals({
    [LEGACY_INTERVAL_KEY]: "15",
    [POLL_TIER_INTERVAL_KEYS.fast]: "10",
    [POLL_TIER_INTERVAL_KEYS.normal]: "60",
    [POLL_TIER_INTERVAL_KEYS.slow]: "300",
  });

  assert.deepEqual(resolved, { fast: 10, normal: 60, slow: 300 });
});

test("resolvePollTierIntervals also accepts tier-name keyed maps", () => {
  // /api/internal/settings/fetch-interval 返回的 fetch_intervals 就是这个形状
  const resolved = resolvePollTierIntervals({ fast: 15, normal: 60, slow: 300 });

  assert.deepEqual(resolved, { fast: 15, normal: 60, slow: 300 });
});

test("resolvePollTierIntervals falls back to the legacy global then to defaults", () => {
  const legacy = resolvePollTierIntervals({ [LEGACY_INTERVAL_KEY]: "15" });
  assert.deepEqual(legacy, { fast: 15, normal: 15, slow: 15 });

  const empty = resolvePollTierIntervals({});
  assert.deepEqual(empty, { fast: 15, normal: 60, slow: 60 });
});

test("resolvePollTierIntervals ignores non-positive and non-numeric values", () => {
  const resolved = resolvePollTierIntervals({
    [POLL_TIER_INTERVAL_KEYS.fast]: "0",
    [POLL_TIER_INTERVAL_KEYS.normal]: "-5",
    [POLL_TIER_INTERVAL_KEYS.slow]: "abc",
    [LEGACY_INTERVAL_KEY]: "45",
  });

  assert.deepEqual(resolved, { fast: 45, normal: 45, slow: 45 });
});

test("the interval floor is low enough for a fast lane but still bounded", () => {
  // 10 秒不是技术约束，只是旧页面上随手写的校验值。
  assert.ok(MIN_INTERVAL_SECONDS <= 5, "fast lane should be able to go below 10s");
  assert.ok(MIN_INTERVAL_SECONDS >= 1, "there must still be a floor");
});

test("every tier has its own settings key", () => {
  const keys = POLL_TIERS.map((tier) => POLL_TIER_INTERVAL_KEYS[tier]);
  assert.equal(new Set(keys).size, POLL_TIERS.length);
  assert.ok(keys.every((key) => key.startsWith("fetch_interval_seconds_")));
});

test("the documented Lark frequency limits are pinned", () => {
  // 飞书开放平台对 im/v1/messages 的频控：50 次/秒 且 1000 次/分钟
  assert.equal(LARK_RATE_LIMIT_PER_SECOND, 50);
  assert.equal(LARK_RATE_LIMIT_PER_MINUTE, 1000);
  assert.ok(SAFE_CALLS_PER_MINUTE < LARK_RATE_LIMIT_PER_MINUTE);
  assert.ok(SAFE_CALLS_PER_MINUTE >= LARK_RATE_LIMIT_PER_MINUTE * 0.7);
});

test("projectCallsPerMinute estimates the API call rate per lane", () => {
  // 20 个频道、每 3 秒一轮 → 每分钟 20 轮 → 400 次
  assert.equal(projectCallsPerMinute(20, 3), 400);
  // 60 个频道、每 60 秒一轮 → 60 次
  assert.equal(projectCallsPerMinute(60, 60), 60);
  assert.equal(projectCallsPerMinute(0, 3), 0);
  assert.equal(projectCallsPerMinute(20, 0), 0);
});

test("a 3-second fast lane stays inside the budget at realistic channel counts", () => {
  // 高频档放 20 个频道 @3s = 400 次/分钟，安全线 800 —— 留了一半余量给翻页
  const fastLane = projectCallsPerMinute(20, 3);
  assert.ok(fastLane <= SAFE_CALLS_PER_MINUTE);
  // 94 个频道全放 3 秒就会超线
  const everything = projectCallsPerMinute(94, 3);
  assert.ok(everything > SAFE_CALLS_PER_MINUTE);
});

test("category wins over volume when suggesting a tier", () => {
  // 快讯频道：不管多忙都走高频
  assert.equal(suggestPollTier({ category: "news", messagesPerDay: 0.5 }), "fast");
  assert.equal(suggestPollTier({ category: "news", messagesPerDay: 500 }), "fast");
  // 研报频道：不依赖时效
  assert.equal(suggestPollTier({ category: "research", messagesPerDay: 0.2 }), "slow");
  assert.equal(suggestPollTier({ category: "research", messagesPerDay: 300 }), "slow");
});

test("volume decides the tier for ordinary channels", () => {
  assert.equal(
    suggestPollTier({ category: null, messagesPerDay: AUTO_TIER_THRESHOLDS.fast + 1 }),
    "fast",
  );
  assert.equal(
    suggestPollTier({ category: null, messagesPerDay: AUTO_TIER_THRESHOLDS.normal }),
    "normal",
  );
  assert.equal(
    suggestPollTier({ category: null, messagesPerDay: AUTO_TIER_THRESHOLDS.normal - 1 }),
    "slow",
  );
});

test("a channel with no message data lands on normal, not slow", () => {
  // 没有数据不等于低频 —— 全新频道不该一上来就被放到 60 秒档。
  assert.equal(suggestPollTier({ category: null, messagesPerDay: undefined }), "normal");
  assert.equal(suggestPollTier({ category: null }), "normal");
  assert.equal(suggestPollTier({ category: null, messagesPerDay: 0 }), "slow");
});
