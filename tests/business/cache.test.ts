import assert from "node:assert/strict";
import test from "node:test";

import { cachedJson } from "../../src/lib/cache";

function withDisabledRedis<T>(fn: () => Promise<T>): Promise<T> {
  const previous = process.env.REDIS_URL;
  delete process.env.REDIS_URL;
  return fn().finally(() => {
    if (previous === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previous;
  });
}

test("coalesces concurrent cold-cache loads for the same key", async () => {
  await withDisabledRedis(async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const key = `test:cache:coalesce:${Date.now()}:${Math.random()}`;
    const loader = async () => {
      calls += 1;
      await gate;
      return { calls };
    };

    const first = cachedJson(key, 60, loader);
    const second = cachedJson(key, 60, loader);
    assert.equal(calls, 1);
    release?.();

    assert.deepEqual(await first, { calls: 1 });
    assert.deepEqual(await second, { calls: 1 });
  });
});

test("releases a failed in-flight load so the next request can retry", async () => {
  await withDisabledRedis(async () => {
    let calls = 0;
    const key = `test:cache:retry:${Date.now()}:${Math.random()}`;

    await assert.rejects(
      cachedJson(key, 60, async () => {
        calls += 1;
        throw new Error("expected loader failure");
      }),
      /expected loader failure/,
    );

    const result = await cachedJson(key, 60, async () => {
      calls += 1;
      return { retried: true };
    });
    assert.equal(calls, 2);
    assert.deepEqual(result, { retried: true });
  });
});
