import assert from "node:assert/strict";
import test from "node:test";
import { resolveFallbackConfigs } from "@/lib/llm-config";

const ENV_KEYS = [
  "LLM_FIRST_FALLBACK_PROVIDER",
  "LLM_FIRST_FALLBACK_ENDPOINT",
  "LLM_FIRST_FALLBACK_MODEL",
  "LLM_FIRST_FALLBACK_API_KEY",
  "CRON_CURRENT_CONVERSATION_LLM_PROVIDER",
  "CRON_CURRENT_CONVERSATION_LLM_ENDPOINT",
  "CRON_CURRENT_CONVERSATION_LLM_MODEL",
  "CRON_CURRENT_CONVERSATION_LLM_API_KEY",
  "LLM_FALLBACK_PROVIDER",
  "LLM_FALLBACK_ENDPOINT",
  "LLM_FALLBACK_MODEL",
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

test("resolveFallbackConfigs orders current conversation LLM before legacy fallback", () => {
  withCleanEnv(() => {
    process.env.LLM_FIRST_FALLBACK_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.LLM_FIRST_FALLBACK_MODEL = "gpt-current";
    process.env.LLM_FIRST_FALLBACK_API_KEY = "current-key";
    process.env.LLM_FALLBACK_ENDPOINT = "https://api.asiai.cloud/v1/chat/completions";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 2);
    assert.equal(fallbacks[0].provider, "openai");
    assert.equal(fallbacks[0].endpoint, "https://new.sharedchat.cc/codex/v1/responses");
    assert.equal(fallbacks[0].model, "gpt-current");
    assert.equal(fallbacks[0].apiKey, "current-key");
    assert.equal(fallbacks[1].endpoint, "https://api.asiai.cloud/v1/chat/completions");
    assert.equal(fallbacks[1].model, "gpt-legacy");
    assert.equal(fallbacks[1].apiKey, "legacy-key");
  });
});

test("resolveFallbackConfigs keeps legacy fallback as second fallback when cron aliases are used", () => {
  withCleanEnv(() => {
    process.env.CRON_CURRENT_CONVERSATION_LLM_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.CRON_CURRENT_CONVERSATION_LLM_MODEL = "gpt-current";
    process.env.CRON_CURRENT_CONVERSATION_LLM_API_KEY = "current-key";
    process.env.LLM_FALLBACK_ENDPOINT = "https://api.asiai.cloud/v1/chat/completions";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 2);
    assert.equal(fallbacks[0].endpoint, "https://new.sharedchat.cc/codex/v1/responses");
    assert.equal(fallbacks[0].model, "gpt-current");
    assert.equal(fallbacks[1].endpoint, "https://api.asiai.cloud/v1/chat/completions");
    assert.equal(fallbacks[1].model, "gpt-legacy");
  });
});

test("resolveFallbackConfigs skips first fallback when it has no api key", () => {
  withCleanEnv(() => {
    process.env.LLM_FIRST_FALLBACK_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
    process.env.LLM_FIRST_FALLBACK_MODEL = "gpt-current";
    process.env.LLM_FALLBACK_ENDPOINT = "https://api.asiai.cloud/v1/chat/completions";
    process.env.LLM_FALLBACK_MODEL = "gpt-legacy";
    process.env.LLM_FALLBACK_API_KEY = "legacy-key";

    const fallbacks = resolveFallbackConfigs({ messages: [] });

    assert.equal(fallbacks.length, 1);
    assert.equal(fallbacks[0].endpoint, "https://api.asiai.cloud/v1/chat/completions");
    assert.equal(fallbacks[0].model, "gpt-legacy");
  });
});
