import assert from "node:assert/strict";
import test from "node:test";
import { resolveSummaryCompareConfig, resolveSummaryCompareMaxTokens } from "@/lib/llm-compare";
import type { ResolvedProviderConfig } from "@/lib/llm-types";

const ENV_KEYS = [
  "LLM_COMPARE_ENDPOINT",
  "LLM_COMPARE_MODEL",
  "LLM_COMPARE_API_KEY",
  "LLM_COMPARE_MAX_TOKENS",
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

test("resolveSummaryCompareConfig returns null when compare api key is absent", () => {
  withCleanEnv(() => {
    assert.equal(resolveSummaryCompareConfig(), null);
  });
});

test("resolveSummaryCompareConfig defaults to SiliconFlow Qwen3-8B", () => {
  withCleanEnv(() => {
    process.env.LLM_COMPARE_API_KEY = "compare-key";

    const config = resolveSummaryCompareConfig();

    assert.ok(config);
    assert.equal(config?.provider, "openai");
    assert.equal(config?.endpoint, "https://api.siliconflow.cn/v1/chat/completions");
    assert.equal(config?.model, "Qwen/Qwen3-8B");
    assert.equal(config?.apiKey, "compare-key");
  });
});

test("resolveSummaryCompareConfig honors explicit compare endpoint and model", () => {
  withCleanEnv(() => {
    process.env.LLM_COMPARE_ENDPOINT = "https://siliconflow.example/v1/chat/completions";
    process.env.LLM_COMPARE_MODEL = "Qwen/Qwen3-8B";
    process.env.LLM_COMPARE_API_KEY = "compare-key";

    const config = resolveSummaryCompareConfig();

    assert.ok(config);
    assert.equal(config?.endpoint, "https://siliconflow.example/v1/chat/completions");
    assert.equal(config?.model, "Qwen/Qwen3-8B");
  });
});

test("resolveSummaryCompareMaxTokens defaults anthropic compare providers to a high cap", () => {
  withCleanEnv(() => {
    const config: ResolvedProviderConfig = {
      provider: "anthropic",
      endpoint: "https://example.com/v1/messages",
      model: "qwen3.5-flash",
      apiKey: "compare-key",
    };

    assert.equal(resolveSummaryCompareMaxTokens(config), 4096);
  });
});

test("resolveSummaryCompareMaxTokens keeps non-anthropic compare providers uncapped by default", () => {
  withCleanEnv(() => {
    const config: ResolvedProviderConfig = {
      provider: "openai",
      endpoint: "https://api.siliconflow.cn/v1/chat/completions",
      model: "Qwen/Qwen3-8B",
      apiKey: "compare-key",
    };

    assert.equal(resolveSummaryCompareMaxTokens(config), null);
  });
});

test("resolveSummaryCompareMaxTokens honors explicit env override", () => {
  withCleanEnv(() => {
    process.env.LLM_COMPARE_MAX_TOKENS = "8192";
    const config: ResolvedProviderConfig = {
      provider: "anthropic",
      endpoint: "https://example.com/v1/messages",
      model: "qwen3.5-flash",
      apiKey: "compare-key",
    };

    assert.equal(resolveSummaryCompareMaxTokens(config), 8192);
  });
});
