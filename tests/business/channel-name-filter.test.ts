import assert from "node:assert/strict";
import test from "node:test";
import {
  createChannelNameMatcher,
  normalizeChannelName,
} from "@/lib/channel-name-filter";

test("normalizeChannelName trims and lowercases, and tolerates nullish input", () => {
  assert.equal(normalizeChannelName("  洪灏  "), "洪灏");
  assert.equal(normalizeChannelName("Fourier Cat"), "fourier cat");
  assert.equal(normalizeChannelName(null), "");
  assert.equal(normalizeChannelName(undefined), "");
});

test("empty query matches every channel (filter is a no-op)", () => {
  const match = createChannelNameMatcher("");
  assert.equal(match("洪灏"), true);
  assert.equal(match(""), true);
  assert.equal(match("anything", "短线游资"), true);
});

test("whitespace-only query is treated as empty", () => {
  const match = createChannelNameMatcher("   ");
  assert.equal(match("洪灏"), true);
});

test("channel name matching is case-insensitive substring matching", () => {
  const match = createChannelNameMatcher("fourier");
  assert.equal(match("Fourier的猫"), true);
  assert.equal(match("FOURIER的猫"), true);
  assert.equal(match("洪灏"), false);
});

test("channel name matching supports Chinese names without case sensitivity", () => {
  const match = createChannelNameMatcher("猫");
  assert.equal(match("Fourier的猫"), true);
  assert.equal(match("洪灏"), false);
});

test("the secondary field (investment style / category) is also searchable", () => {
  const match = createChannelNameMatcher("短线游资");
  assert.equal(match("某个频道", "短线游资"), true);
  assert.equal(match("某个频道", "中长线价值"), false);
  assert.equal(match("某个频道", null), false);
  assert.equal(match("某个频道", ""), false);
});

test("matcher rejects channels that share no substring with the query", () => {
  const match = createChannelNameMatcher("不存在");
  assert.equal(match("洪灏"), false);
  assert.equal(match("震哥"), false);
});
