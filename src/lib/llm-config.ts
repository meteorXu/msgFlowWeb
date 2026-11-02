import type { CallLLMOptions, LLMProvider, ResolvedProviderConfig } from "@/lib/llm-types";

// 主路:自建代理上的 MiniMax-Text-01,走 **Anthropic 协议**(/v1/messages)。
// 该代理同时兼容 OpenAI 协议(/v1/chat/completions),但这里用 anthropic:
// buildAnthropicBody 会把 system 提为顶层字段并带 thinking:{type:"disabled"},
// 实测代理完整支持(system 被遵循、stop_reason=end_turn、base_resp.status_code=0)。
// 注意这**不是** MiniMax 官方地址 api.minimaxi.com —— 官方要长 JWT 凭证,
// 该代理接受 sk- 形式的 key。实测 2026-07-26 可用,延迟 0.7~1.2s。
export const DEFAULT_PRIMARY_PROVIDER = "anthropic" as const;
export const DEFAULT_PRIMARY_MODEL = "MiniMax-Text-01";

// 备用:原主路的 gpt-5.4,主路失败时接管
const DEFAULT_SECONDARY_FALLBACK_PROVIDER = "openai" as const;
const DEFAULT_SECONDARY_FALLBACK_ENDPOINT = "https://anytokens.cc/v1/responses";
const DEFAULT_SECONDARY_FALLBACK_MODEL = "gpt-5.4";

const DEFAULT_THIRD_FALLBACK_PROVIDER = "off" as const;
const DEFAULT_THIRD_FALLBACK_ENDPOINT = "";
const DEFAULT_THIRD_FALLBACK_MODEL = "";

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

function normalizeProviderEndpoint(provider: LLMProvider, endpoint: string): string {
  const normalized = normalizeEndpoint(endpoint);
  if (provider !== "openai") return normalized;
  if (/\/v\d+$/i.test(normalized)) return `${normalized}/chat/completions`;
  return normalized;
}

function normalizeOptionalEndpoint(endpoint: string | null): string | null {
  return endpoint ? normalizeEndpoint(endpoint) : null;
}

function isForbiddenEndpoint(endpoint: string): boolean {
  const normalized = endpoint.toLowerCase();
  return normalized.includes("baidubce.com") || normalized.includes("/anthropic/coding/");
}

export function assertAllowedEndpoint(config: ResolvedProviderConfig, role: "primary" | "fallback"): void {
  if (!config.endpoint) {
    throw new Error(`${role} endpoint is not configured`);
  }
  try {
    const parsed = new URL(config.endpoint);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
  } catch {
    throw new Error(`${role} endpoint is invalid`);
  }
  if (isForbiddenEndpoint(config.endpoint)) {
    throw new Error(`${role} endpoint is disabled: baidu coding endpoint is not allowed`);
  }
}

function envStr(name: string): string | null {
  const v = process.env[name]?.trim();
  return v || null;
}

function parseModelPool(raw: string | null): string[] | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();

  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const models = parsed
          .map((item) => (typeof item === "string" ? item.trim() : ""))
          .filter(Boolean);
        return models.length > 0 ? Array.from(new Set(models)) : undefined;
      }
    } catch {
      // Fall back to the legacy space/comma-separated parser below.
    }
  }

  const models = trimmed.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
  return models.length > 0 ? Array.from(new Set(models)) : undefined;
}

export function resolvePrimaryConfig(opts: CallLLMOptions): ResolvedProviderConfig {
  const provider = (opts.provider
    ?? envStr("LLM_PROVIDER")?.toLowerCase()
    ?? DEFAULT_PRIMARY_PROVIDER) as LLMProvider;

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeProviderEndpoint(provider,
        opts.endpoint ?? envStr("LLM_ENDPOINT") ?? "",
      ),
      model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.apiKey ?? envStr("LLM_API_KEY") ?? "",
      modelPool: parseModelPool(envStr("LLM_MODEL_POOL")),
    };
  }

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeProviderEndpoint(provider,
        opts.endpoint ?? envStr("LLM_ENDPOINT") ?? "",
      ),
      model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.apiKey ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"]) ?? "",
      modelPool: parseModelPool(envStr("LLM_MODEL_POOL")),
    };
  }

  return {
    provider: "openai",
    endpoint: normalizeProviderEndpoint("openai",
      opts.endpoint ?? envStr("LLM_ENDPOINT") ?? "",
    ),
    model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.apiKey ?? envStr("LLM_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
    modelPool: parseModelPool(envStr("LLM_MODEL_POOL")),
  };
}

function resolveOpenAIConfig(input: {
  provider: LLMProvider;
  endpoint: string;
  model: string;
  apiKey: string;
  modelPool?: string[];
}): ResolvedProviderConfig {
  if (input.provider === "minimax") {
    return {
      provider: "minimax",
      endpoint: normalizeProviderEndpoint("minimax", input.endpoint),
      model: input.model,
      apiKey: input.apiKey || firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"]) || "",
      modelPool: input.modelPool,
    };
  }

  if (input.provider === "anthropic") {
    return {
      provider: "anthropic",
      endpoint: normalizeProviderEndpoint("anthropic", input.endpoint),
      model: input.model,
      apiKey: input.apiKey,
      modelPool: input.modelPool,
    };
  }

  return {
    provider: "openai",
    endpoint: normalizeProviderEndpoint("openai", input.endpoint),
    model: input.model,
    apiKey: input.apiKey || envStr("OPENAI_API_KEY") || "",
    modelPool: input.modelPool,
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
    envStr("LLM_FIRST_FALLBACK_PROVIDER")?.toLowerCase()
    ?? envStr("CRON_CURRENT_CONVERSATION_LLM_PROVIDER")?.toLowerCase()
    ?? "openai"
  ) as LLMProvider | "none" | "off";
  const secondEnvProvider = (
    opts.fallbackProvider
    ?? envStr("LLM_FALLBACK_PROVIDER")?.toLowerCase()
    ?? DEFAULT_SECONDARY_FALLBACK_PROVIDER
  ) as LLMProvider | "none" | "off";
  const thirdEnvProvider = (
    opts.thirdFallbackProvider
    ?? envStr("LLM_THIRD_FALLBACK_PROVIDER")?.toLowerCase()
    ?? DEFAULT_THIRD_FALLBACK_PROVIDER
  ) as LLMProvider | "none" | "off";

  const fallbacks: ResolvedProviderConfig[] = [];

  if (firstEnvProvider !== "none" && firstEnvProvider !== "off") {
    const endpoint = normalizeOptionalEndpoint(
      envStr("LLM_FIRST_FALLBACK_ENDPOINT")
      ?? envStr("CRON_CURRENT_CONVERSATION_LLM_ENDPOINT"),
    );
    if (endpoint) {
      pushConfiguredFallback(
        fallbacks,
        resolveOpenAIConfig({
          provider: firstEnvProvider,
          endpoint,
          model: envStr("LLM_FIRST_FALLBACK_MODEL")
            ?? envStr("CRON_CURRENT_CONVERSATION_LLM_MODEL")
            ?? DEFAULT_PRIMARY_MODEL,
          apiKey: envStr("LLM_FIRST_FALLBACK_API_KEY")
            ?? envStr("CRON_CURRENT_CONVERSATION_LLM_API_KEY")
            ?? "",
          modelPool: parseModelPool(
            envStr("LLM_FIRST_FALLBACK_MODEL_POOL")
            ?? envStr("CRON_CURRENT_CONVERSATION_LLM_MODEL_POOL"),
          ),
        }),
      );
    }
  }

  if (secondEnvProvider !== "none" && secondEnvProvider !== "off") {
    const endpoint = normalizeOptionalEndpoint(
      opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT") ?? DEFAULT_SECONDARY_FALLBACK_ENDPOINT,
    );
    if (endpoint) {
      pushConfiguredFallback(
        fallbacks,
        resolveOpenAIConfig({
          provider: secondEnvProvider,
          endpoint,
          model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_SECONDARY_FALLBACK_MODEL,
          apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? "",
          modelPool: parseModelPool(envStr("LLM_FALLBACK_MODEL_POOL")),
        }),
      );
    }
  }

  if (thirdEnvProvider !== "none" && thirdEnvProvider !== "off") {
    pushConfiguredFallback(
      fallbacks,
      resolveOpenAIConfig({
        provider: thirdEnvProvider,
        endpoint: opts.thirdFallbackEndpoint
          ?? envStr("LLM_THIRD_FALLBACK_ENDPOINT")
          ?? DEFAULT_THIRD_FALLBACK_ENDPOINT,
        model: opts.thirdFallbackModel
          ?? envStr("LLM_THIRD_FALLBACK_MODEL")
          ?? DEFAULT_THIRD_FALLBACK_MODEL,
        apiKey: opts.thirdFallbackApiKey
          ?? envStr("LLM_THIRD_FALLBACK_API_KEY")
          ?? "",
        modelPool: parseModelPool(envStr("LLM_THIRD_FALLBACK_MODEL_POOL")),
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
    const endpoint = normalizeOptionalEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT"));
    if (!endpoint) return null;
    return {
      provider,
      endpoint,
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_SECONDARY_FALLBACK_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY")
        ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"])
        ?? "",
    };
  }

  if (provider === "anthropic") {
    const endpoint = normalizeOptionalEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT"));
    if (!endpoint) return null;
    return {
      provider,
      endpoint,
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? "",
    };
  }

  const endpoint = normalizeOptionalEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT"));
  if (!endpoint) return null;
  return {
    provider: "openai",
    endpoint: normalizeProviderEndpoint("openai", endpoint),
    model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
  };
}

export const DEFAULT_TIMEOUT_MS = 60_000;
