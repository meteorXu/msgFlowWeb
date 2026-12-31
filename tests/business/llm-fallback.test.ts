import assert from "node:assert/strict";
import test from "node:test";
import { callLLM, callSingleProvider, resetPrimaryAuthBreakerForTests } from "@/lib/llm";
import { shouldFallback } from "@/lib/llm-fallback";
import type { ResolvedProviderConfig } from "@/lib/llm-types";

test("shouldFallback treats empty provider pool as retryable", () => {
  assert.equal(shouldFallback("No model available in provider pool"), true);
});

test("shouldFallback treats fetch/network failures as retryable", () => {
  assert.equal(shouldFallback("TypeError: fetch failed"), true);
  assert.equal(shouldFallback("Connection timed out"), true);
});

test("callSingleProvider skips a quota-exhausted model and uses the next pool model", async () => {
  const originalFetch = global.fetch;
  const originalRedisUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;

  const calls: string[] = [];
  global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const model = body.model ?? "";
    calls.push(model);

    if (model === "qwen3.5-flash") {
      return new Response(JSON.stringify({
        request_id: "quota-hit",
        code: "AccessDenied",
        message: "The free quota has been exhausted. To continue accessing the model on a paid basis, please complete your payment information.",
      }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      content: [{ type: "text", text: "ok from fallback model" }],
      usage: { input_tokens: 12, output_tokens: 34 },
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const config: ResolvedProviderConfig = {
      provider: "anthropic",
      endpoint: "https://example.com/v1/messages",
      model: "qwen3.5-flash",
      apiKey: "test-key",
      modelPool: ["qwen3.5-flash", "qwen3.5-flash-2026-02-23"],
    };

    const result = await callSingleProvider(config, {
      messages: [{ role: "user", content: "hello" }],
      purpose: "test",
      timeoutMs: 5_000,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.model, "qwen3.5-flash-2026-02-23");
      assert.equal(result.content, "ok from fallback model");
    }
    assert.deepEqual(calls, ["qwen3.5-flash", "qwen3.5-flash-2026-02-23"]);
  } finally {
    global.fetch = originalFetch;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  }
});

test("callSingleProvider skips a retryable 502 and uses the next pool model", async () => {
  const originalFetch = global.fetch;
  const originalRedisUrl = process.env.REDIS_URL;
  delete process.env.REDIS_URL;

  const calls: string[] = [];
  global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const model = body.model ?? "";
    calls.push(model);

    if (model === "deepseek-v4.1-flash") {
      return new Response(JSON.stringify({
        error: { message: "Upstream request failed", type: "upstream_error" },
      }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({
      output_text: "ok from healthy fallback model",
    }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const config: ResolvedProviderConfig = {
      provider: "openai",
      endpoint: "https://example.com/v1/responses",
      model: "deepseek-v4.1-flash",
      apiKey: "test-key",
      modelPool: ["deepseek-v4.1-flash", "MiniMax-M3.1-Flash"],
    };

    const result = await callSingleProvider(config, {
      messages: [{ role: "user", content: "hello" }],
      purpose: "test",
      timeoutMs: 5_000,
    });

    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.model, "MiniMax-M3.1-Flash");
      assert.equal(result.content, "ok from healthy fallback model");
    }
    // callProvider retries a 5xx once on the same model before the pool moves on.
    assert.deepEqual(calls, [
      "deepseek-v4.1-flash",
      "deepseek-v4.1-flash",
      "MiniMax-M3.1-Flash",
    ]);
  } finally {
    global.fetch = originalFetch;
    if (originalRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = originalRedisUrl;
  }
});

test("callSingleProvider stops rotating the model pool on invalid api key", async () => {
  const originalFetch = global.fetch;
  const calls: string[] = [];

  global.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model?: string };
    const model = body.model ?? "";
    calls.push(model);

    return new Response(JSON.stringify({
      request_id: "bad-key",
      code: "InvalidApiKey",
      message: "Incorrect API key provided.",
    }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    const config: ResolvedProviderConfig = {
      provider: "anthropic",
      endpoint: "https://example-auth.com/v1/messages",
      model: "qwen3.5-flash",
      apiKey: "bad-key",
      modelPool: ["qwen3.5-flash", "qwen-math-turbo", "qwen-max"],
    };

    const result = await callSingleProvider(config, {
      messages: [{ role: "user", content: "hello" }],
      purpose: "test",
      timeoutMs: 5_000,
    });

    assert.equal(result.ok, false);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls, ["qwen3.5-flash"]);
  } finally {
    global.fetch = originalFetch;
  }
});

// ---- 主路鉴权失败的短时熔断（#140）-------------------------------------

const BREAKER_ENV_KEYS = [
  "LLM_PROVIDER",
  "LLM_ENDPOINT",
  "LLM_MODEL",
  "LLM_MODEL_POOL",
  "LLM_API_KEY",
  "LLM_FIRST_FALLBACK_PROVIDER",
  "LLM_FIRST_FALLBACK_ENDPOINT",
  "LLM_FIRST_FALLBACK_MODEL",
  "LLM_FIRST_FALLBACK_MODEL_POOL",
  "LLM_FIRST_FALLBACK_API_KEY",
  "REDIS_URL",
] as const;

function withBreakerEnv(fn: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const key of BREAKER_ENV_KEYS) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }
  resetPrimaryAuthBreakerForTests();
  // 主路：坏 key 的 anthropic 端点；回退：可达的 openai responses 端点。
  process.env.LLM_PROVIDER = "anthropic";
  process.env.LLM_ENDPOINT = "https://primary-auth.example/v1/messages";
  process.env.LLM_MODEL = "primary-model";
  process.env.LLM_API_KEY = "bad-primary-key";
  process.env.LLM_MODEL_POOL = '["primary-model"]';
  process.env.LLM_FIRST_FALLBACK_PROVIDER = "openai";
  process.env.LLM_FIRST_FALLBACK_ENDPOINT = "https://fallback.example/v1/responses";
  process.env.LLM_FIRST_FALLBACK_MODEL = "fallback-model";
  process.env.LLM_FIRST_FALLBACK_API_KEY = "good-fallback-key";
  process.env.LLM_FIRST_FALLBACK_MODEL_POOL = '["fallback-model"]';

  const run = fn();
  return run.finally(() => {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetPrimaryAuthBreakerForTests();
  });
}

/** 主路 401、回退 200；记录每个端点被打了多少次。 */
function authFailThenFallbackFetch(): { calls: { primary: number; fallback: number }; restore: () => void } {
  const originalFetch = global.fetch;
  const calls = { primary: 0, fallback: 0 };
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("primary-auth.example")) {
      calls.primary += 1;
      return new Response(JSON.stringify({
        error: { type: "authentication_error", message: "invalid api key" },
      }), { status: 401, headers: { "Content-Type": "application/json" } });
    }
    calls.fallback += 1;
    return new Response(JSON.stringify({ output_text: "ok from fallback" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, restore: () => { global.fetch = originalFetch; } };
}

test("主路 401 后的后续调用直接走回退，不再每次先打一次主路（#140）", async () => {
  await withBreakerEnv(async () => {
    const { calls, restore } = authFailThenFallbackFetch();
    try {
      const opts = { messages: [{ role: "user" as const, content: "hello" }], purpose: "test-breaker", timeoutMs: 5_000 };

      // 第一次：主路 401 → 熔断 → 回退成功。
      const first = await callLLM(opts);
      assert.equal(first.ok, true);
      assert.equal(calls.primary, 1, "第一次调用要先打一次主路才发现 401");
      assert.equal(calls.fallback, 1);

      // 第二、三次：冷却期内，主路一次都不打，直接回退。
      const second = await callLLM(opts);
      const third = await callLLM(opts);
      assert.equal(second.ok, true);
      assert.equal(third.ok, true);
      assert.equal(calls.primary, 1, "冷却期内后续调用不得再打主路");
      assert.equal(calls.fallback, 3, "后续调用直接走回退");
    } finally {
      restore();
    }
  });
});

test("换一把主路 key 后熔断不再生效（熔断按 key 指纹隔离）", async () => {
  await withBreakerEnv(async () => {
    const { calls, restore } = authFailThenFallbackFetch();
    try {
      const opts = { messages: [{ role: "user" as const, content: "hello" }], purpose: "test-breaker-key", timeoutMs: 5_000 };
      await callLLM(opts);
      assert.equal(calls.primary, 1);
      await callLLM(opts);
      assert.equal(calls.primary, 1, "同一把坏 key：冷却期内不再打主路");

      // 换 key（例如运维刚修好配置）：指纹变了，立刻重新试探主路。
      process.env.LLM_API_KEY = "replaced-primary-key";
      await callLLM(opts);
      assert.equal(calls.primary, 2, "换了 key 必须重新试探主路");
    } finally {
      restore();
    }
  });
});

test("callSingleProvider 不受主路熔断影响（其它调用方照旧直连）", async () => {
  const originalFetch = global.fetch;
  let primaryCalls = 0;
  global.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("primary-auth.example")) {
      primaryCalls += 1;
      return new Response(JSON.stringify({ error: { message: "invalid api key" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    resetPrimaryAuthBreakerForTests();
    const config: ResolvedProviderConfig = {
      provider: "anthropic",
      endpoint: "https://primary-auth.example/v1/messages",
      model: "m",
      apiKey: "bad-primary-key",
    };
    const a = await callSingleProvider(config, { messages: [{ role: "user", content: "x" }], purpose: "t", timeoutMs: 5_000 });
    const b = await callSingleProvider(config, { messages: [{ role: "user", content: "x" }], purpose: "t", timeoutMs: 5_000 });
    assert.equal(a.ok, false);
    assert.equal(b.ok, false);
    assert.equal(primaryCalls, 2, "callSingleProvider 每次都真打，不被熔断拦");
  } finally {
    global.fetch = originalFetch;
  }
});
