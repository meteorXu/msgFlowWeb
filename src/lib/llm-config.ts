import type { CallLLMOptions, LLMProvider, ResolvedProviderConfig } from "@/lib/llm-types";

export const DEFAULT_PRIMARY_PROVIDER = "minimax" as const;
const DEFAULT_PRIMARY_ENDPOINT = "https://api.minimaxi.com/v1/text/chatcompletion_v2";
export const DEFAULT_PRIMARY_MODEL = "MiniMax-Text-01";

const DEFAULT_CURRENT_CONVERSATION_FALLBACK_PROVIDER = "openai" as const;
const DEFAULT_CURRENT_CONVERSATION_FALLBACK_ENDPOINT = "https://new.sharedchat.cc/codex/v1/responses";
const DEFAULT_CURRENT_CONVERSATION_FALLBACK_MODEL = "gpt-5.4";

const DEFAULT_SECONDARY_FALLBACK_PROVIDER = "openai" as const;
const DEFAULT_SECONDARY_FALLBACK_ENDPOINT = "https://api.asiai.cloud/v1/chat/completions";
const DEFAULT_SECONDARY_FALLBACK_MODEL = "gpt-5.4";

function firstNonEmpty(names: readonly string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

function normalizeEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, "");
}

function normalizeSecondFallbackEndpoint(endpoint: string | null): string {
  const normalized = normalizeEndpoint(endpoint || DEFAULT_SECONDARY_FALLBACK_ENDPOINT);
  return normalized === "https://anytokens.cc"
    ? DEFAULT_SECONDARY_FALLBACK_ENDPOINT
    : normalized;
}

function isForbiddenEndpoint(endpoint: string): boolean {
  const normalized = endpoint.toLowerCase();
  return normalized.includes("baidubce.com") || normalized.includes("/anthropic/coding/");
}

export function assertAllowedEndpoint(config: ResolvedProviderConfig, role: "primary" | "fallback"): void {
  if (isForbiddenEndpoint(config.endpoint)) {
    throw new Error(`${role} endpoint is disabled: baidu coding endpoint is not allowed`);
  }
}

function envStr(name: string): string | null {
  const v = process.env[name]?.trim();
  return v || null;
}

export function resolvePrimaryConfig(opts: CallLLMOptions): ResolvedProviderConfig {
  const provider = (opts.provider
    ?? envStr("LLM_PROVIDER")?.toLowerCase()
    ?? DEFAULT_PRIMARY_PROVIDER) as LLMProvider;

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        opts.endpoint ?? envStr("LLM_ENDPOINT") ?? DEFAULT_PRIMARY_ENDPOINT,
      ),
      model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.apiKey ?? envStr("LLM_API_KEY") ?? "",
    };
  }

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        opts.endpoint ?? envStr("LLM_ENDPOINT") ?? DEFAULT_PRIMARY_ENDPOINT,
      ),
      model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.apiKey ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"]) ?? "",
    };
  }

  return {
    provider: "openai",
    endpoint: normalizeEndpoint(
      opts.endpoint ?? envStr("LLM_ENDPOINT") ?? DEFAULT_PRIMARY_ENDPOINT,
    ),
    model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.apiKey ?? envStr("LLM_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
  };
}

function resolveOpenAIConfig(input: {
  provider: LLMProvider;
  endpoint: string;
  model: string;
  apiKey: string;
}): ResolvedProviderConfig {
  if (input.provider === "minimax") {
    return {
      provider: "minimax",
      endpoint: normalizeEndpoint(input.endpoint),
      model: input.model,
      apiKey: input.apiKey || firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"]) || "",
    };
  }

  if (input.provider === "anthropic") {
    return {
      provider: "anthropic",
      endpoint: normalizeEndpoint(input.endpoint),
      model: input.model,
      apiKey: input.apiKey,
    };
  }

  return {
    provider: "openai",
    endpoint: normalizeEndpoint(input.endpoint),
    model: input.model,
    apiKey: input.apiKey || envStr("OPENAI_API_KEY") || "",
  };
}

function sameProviderConfig(a: ResolvedProviderConfig, b: ResolvedProviderConfig): boolean {
  return a.provider === b.provider && a.endpoint === b.endpoint && a.model === b.model;
}

function pushConfiguredFallback(fallbacks: ResolvedProviderConfig[], config: ResolvedProviderConfig): void {
  if (!config.apiKey) return;
  if (!fallbacks.some((existing) => sameProviderConfig(existing, config))) {
    fallbacks.push(config);
  }
}

export function resolveFallbackConfigs(opts: CallLLMOptions): ResolvedProviderConfig[] {
  const firstEnvProvider = (
    opts.firstFallbackProvider
    ?? envStr("LLM_FIRST_FALLBACK_PROVIDER")?.toLowerCase()
    ?? envStr("CRON_CURRENT_CONVERSATION_LLM_PROVIDER")?.toLowerCase()
    ?? DEFAULT_CURRENT_CONVERSATION_FALLBACK_PROVIDER
  ) as LLMProvider | "none" | "off";
  const secondEnvProvider = (
    opts.fallbackProvider
    ?? envStr("LLM_FALLBACK_PROVIDER")?.toLowerCase()
    ?? DEFAULT_SECONDARY_FALLBACK_PROVIDER
  ) as LLMProvider | "none" | "off";

  const fallbacks: ResolvedProviderConfig[] = [];

  if (firstEnvProvider !== "none" && firstEnvProvider !== "off") {
    pushConfiguredFallback(
      fallbacks,
      resolveOpenAIConfig({
        provider: firstEnvProvider,
        endpoint: opts.firstFallbackEndpoint
          ?? envStr("LLM_FIRST_FALLBACK_ENDPOINT")
          ?? envStr("CRON_CURRENT_CONVERSATION_LLM_ENDPOINT")
          ?? DEFAULT_CURRENT_CONVERSATION_FALLBACK_ENDPOINT,
        model: opts.firstFallbackModel
          ?? envStr("LLM_FIRST_FALLBACK_MODEL")
          ?? envStr("CRON_CURRENT_CONVERSATION_LLM_MODEL")
          ?? DEFAULT_CURRENT_CONVERSATION_FALLBACK_MODEL,
        apiKey: opts.firstFallbackApiKey
          ?? envStr("LLM_FIRST_FALLBACK_API_KEY")
          ?? envStr("CRON_CURRENT_CONVERSATION_LLM_API_KEY")
          ?? "",
      }),
    );
  }

  if (secondEnvProvider !== "none" && secondEnvProvider !== "off") {
    pushConfiguredFallback(
      fallbacks,
      resolveOpenAIConfig({
        provider: secondEnvProvider,
        endpoint: normalizeSecondFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
        model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_SECONDARY_FALLBACK_MODEL,
        apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? "",
      }),
    );
  }

  return fallbacks;
}

export function resolveFallbackConfig(opts: CallLLMOptions): ResolvedProviderConfig | null {
  const envProvider = (opts.fallbackProvider ?? envStr("LLM_FALLBACK_PROVIDER")?.toLowerCase()) || null;
  if (envProvider === "none" || envProvider === "off") return null;

  const provider = (envProvider || DEFAULT_SECONDARY_FALLBACK_PROVIDER) as LLMProvider;

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeSecondFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_SECONDARY_FALLBACK_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY")
        ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"])
        ?? "",
    };
  }

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeSecondFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? "",
    };
  }

  return {
    provider: "openai",
    endpoint: normalizeSecondFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
    model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
  };
}

export const DEFAULT_TIMEOUT_MS = 60_000;
