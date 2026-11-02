import assert from "node:assert/strict";
import test from "node:test";
import {
  consumeAiRateLimit,
  resetAiRateLimitsForTests,
  type AiRateLimitPolicy,
} from "@/lib/ai-rate-limit";

const POLICY: AiRateLimitPolicy = {
  scope: "test_scope",
  limit: 2,
  windowSeconds: 60,
};

test("AI rate limits are isolated by user and scope", async () => {
  resetAiRateLimitsForTests();
  const originalRedisUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;

  try {
    assert.equal((await consumeAiRateLimit("user-a", POLICY)).allowed, true);
    assert.equal((await consumeAiRateLimit("user-a", POLICY)).remaining, 0);
    assert.equal((await consumeAiRateLimit("user-a", POLICY)).allowed, false);
    assert.equal((await consumeAiRateLimit("user-b", POLICY)).allowed, true);
    assert.equal((await consumeAiRateLimit("user-a", { ...POLICY, scope: "other_scope" })).allowed, true);
  } finally {
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
    resetAiRateLimitsForTests();
  }
});
