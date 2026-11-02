import assert from "node:assert/strict";
import test from "node:test";
import { assertAllowedEndpoint, resolveFallbackConfigs, resolvePrimaryConfig } from "@/lib/llm-config";

const ENV_KEYS = [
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
  "CRON_CURRENT_CONVERSATION_LLM_PROVIDER",
  "CRON_CURRENT_CONVERSATION_LLM_ENDPOINT",
  "CRON_CURRENT_CONVERSATION_LLM_MODEL",
  "CRON_CURRENT_CONVERSATION_LLM_MODEL_POOL",
  "CRON_CURRENT_CONVERSATION_LLM_API_KEY",
  "LLM_FALLBACK_PROVIDER",
  "LLM_FALLBACK_ENDPOINT",
  "LLM_FALLBACK_MODEL",
  "LLM_FALLBACK_MODEL_POOL",
  "LLM_FALLBACK_API_KEY",
  "OPENAI_API_KEY",
] as const;

function withCleanEnv(fn: () => void) {
  const previous = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) {
    previous.set(key, process.env[key]);
    delete process.env[key];
  }

  try {
    fn();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("resolvePrimaryConfig has no hard-coded endpoint fallback", () => {
  withCleanEnv(() => {
    const primary = resolvePrimaryConfig({ messages: [] });

    assert.equal(primary.provider, "anthropic");
    assert.equal(primary.endpoint, "");
    assert.equal(primary.model, "MiniMax-Text-01");
    assert.equal(primary.apiKey, "");
    assert.throws(() => assertAllowedEndpoint(primary, "primary"), /endpoint is not configured/);
  });
});

test("assertAllowedEndpoint rejects malformed endpoint configuration", () => {
  assert.throws(() => assertAllowedEndpoint({
    provider: "anthropic",
    endpoint: "not a URL",
    model: "test",
    apiKey: "test-key",
  }, "primary"), /endpoint is invalid/);
});

test("resolvePrimaryConfig reads explicit openai env config", () => {
  withCleanEnv(() => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_ENDPOINT = "https://primary.example/v1/chat/completions";
    process.env.LLM_MODEL = "gpt-primary";
    process.env.LLM_API_KEY = "primary-key";

    const primary = resolvePrimaryConfig({ messages: [] });

    assert.equal(primary.provider, "openai");
    assert.equal(primary.endpoint, "https://primary.example/v1/chat/completions");
    assert.equal(primary.model, "gpt-primary");
    assert.equal(primary.apiKey, "primary-key");
  });
});

test("resolvePrimaryConfig appends chat completions to openai v1 base url", () => {
  withCleanEnv(() => {
    process.env.LLM_PROVIDER = "openai";
    process.env.LLM_ENDPOINT = "https://cogate.cn/v1";
    process.env.LLM_MODEL = "gpt-5.4";
    process.env.LLM_API_KEY = "primary-key";

    const primary = resolvePrimaryConfig({ messages: [] });

    assert.equal(primary.endpoint, "https://cogate.cn/v1/chat/completions");
  });
});

test("resolvePrimaryConfig parses model pool", () => {
  withCleanEnv(() => {
    process.env.LLM_PROVIDER = "anthropic";
    process.env.LLM_ENDPOINT = "https://example.com/v1/messages";
    process.env.LLM_MODEL = "qwen3.5-flash";
    process.env.LLM_MODEL_POOL = "qwen3.5-flash qwen3.5-flash-2026-02-23 qwen-max";
    process.env.LLM_API_KEY = "primary-key";

    const primary = resolvePrimaryConfig({ messages: [] });

    assert.equal(primary.provider, "anthropic");
    assert.deepEqual(primary.modelPool, ["qwen3.5-flash", "qwen3.5-flash-2026-02-23", "qwen-max"]);
  });
});

test("resolvePrimaryConfig parses model pool from JSON array", () => {
  withCleanEnv(() => {
    process.env.LLM_PROVIDER = "anthropic";
    process.env.LLM_ENDPOINT = "https://example.com/v1/messages";
    process.env.LLM_MODEL = "qwen3.5-flash";
    process.env.LLM_MODEL_POOL = '["qwen3.5-flash", "qwen3.5-flash-2026-02-23", "qwen-max"]';
    process.env.LLM_API_KEY = "primary-key";

    const primary = resolvePrimaryConfig({ messages: [] });

    assert.equal(primary.provider, "anthropic");
    assert.deepEqual(primary.modelPool, ["qwen3.5-flash", "qwen3.5-flash-2026-02-23", "qwen-max"]);
  });
});

test("resolveFallbackConfigs orders current conversation LLM before legacy fallback", () => {
  withCleanEnv(() => {
    process.env.LLM_FIRST_FALLBACK_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.LLM_FIRST_FALLBACK_MODEL = "gpt-current";
    process.env.LLM_FIRST_FALLBACK_API_KEY = "current-key";
    process.env.LLM_FALLBACK_PROVIDER = "openai";
    process.env.LLM_FALLBACK_ENDPOINT = "https://legacy.example/v1/responses";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 2);
    assert.equal(fallbacks[0].provider, "openai");
    assert.equal(fallbacks[0].endpoint, "https://new.sharedchat.cc/codex/v1/responses");
    assert.equal(fallbacks[0].model, "gpt-current");
    assert.equal(fallbacks[0].apiKey, "current-key");
    assert.equal(fallbacks[1].endpoint, "https://legacy.example/v1/responses");
    assert.equal(fallbacks[1].model, "gpt-legacy");
    assert.equal(fallbacks[1].apiKey, "legacy-key");
  });
});

test("resolveFallbackConfigs keeps legacy fallback as second fallback when cron aliases are used", () => {
  withCleanEnv(() => {
    process.env.CRON_CURRENT_CONVERSATION_LLM_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.CRON_CURRENT_CONVERSATION_LLM_MODEL = "gpt-current";
    process.env.CRON_CURRENT_CONVERSATION_LLM_API_KEY = "current-key";
    process.env.LLM_FALLBACK_PROVIDER = "openai";
    process.env.LLM_FALLBACK_ENDPOINT = "https://legacy.example/v1/responses";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 2);
    assert.equal(fallbacks[0].endpoint, "https://new.sharedchat.cc/codex/v1/responses");
    assert.equal(fallbacks[0].model, "gpt-current");
    assert.equal(fallbacks[1].endpoint, "https://legacy.example/v1/responses");
    assert.equal(fallbacks[1].model, "gpt-legacy");
  });
});

test("resolveFallbackConfigs skips first fallback when it has no api key", () => {
  withCleanEnv(() => {
    process.env.LLM_FIRST_FALLBACK_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.LLM_FIRST_FALLBACK_MODEL = "gpt-current";
    process.env.LLM_FALLBACK_PROVIDER = "openai";
    process.env.LLM_FALLBACK_ENDPOINT = "https://legacy.example/v1/responses";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 1);
    assert.equal(fallbacks[0].endpoint, "https://legacy.example/v1/responses");
    assert.equal(fallbacks[0].model, "gpt-legacy");
  });
});
