import assert from "node:assert/strict";
import test from "node:test";
import { callSingleProvider } from "@/lib/llm";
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
