/**
 * llm.ts - unified LLM call layer.
 *
 * Default provider order:
 *   1. primary: MiniMax ChatCompletion (MiniMax-Text-01)
 *   2. fallback: OpenAI-compatible endpoint, if configured
 *
 * Baidu/Qianfan coding endpoints are explicitly blocked at runtime.
 */import { prisma } from "@/lib/db";
import { logError, logInfo, logWarn, requestId } from "@/lib/server-log";

// ---- 默认 provider 配置 ----

const DEFAULT_PRIMARY_PROVIDER = "minimax" as const;
const DEFAULT_PRIMARY_ENDPOINT = "https://api.minimaxi.com/v1/text/chatcompletion_v2";
const DEFAULT_PRIMARY_MODEL = "MiniMax-Text-01";

const DEFAULT_FALLBACK_PROVIDER = "openai" as const;
const DEFAULT_FALLBACK_ENDPOINT = "https://api.asiai.cloud/v1/chat/completions";
const DEFAULT_FALLBACK_MODEL = "gpt-5.4";

// ---- 超时 / 费用 ----

const DEFAULT_TIMEOUT_MS = 60_000;

// ---- 类型 ----

type LLMProvider = "anthropic" | "minimax" | "openai";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CallLLMOptions {
  messages: LLMMessage[];
  model?: string;
  endpoint?: string;
  apiKey?: string;
  provider?: LLMProvider;
  fallbackModel?: string;
  fallbackEndpoint?: string;
  fallbackApiKey?: string;
  fallbackProvider?: LLMProvider;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  channelId?: string | null;
  purpose?: string;
}

export interface LLMSuccess {
  ok: true;
  content: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  model: string;
  latencyMs: number;
  provider: LLMProvider;
}

export interface LLMError {
  ok: false;
  error: string;
  model: string;
  latencyMs: number;
  provider: LLMProvider;
}

export type LLMResult = LLMSuccess | LLMError;

interface ResolvedProviderConfig {
  provider: LLMProvider;
  endpoint: string;
  model: string;
  apiKey: string;
}

// ---- env helpers ----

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

function normalizeFallbackEndpoint(endpoint: string | null): string {
  const normalized = normalizeEndpoint(endpoint || DEFAULT_FALLBACK_ENDPOINT);
  return normalized === "https://anytokens.cc"
    || normalized === "https://new.sharedchat.cc/codex/v1/responses"
    ? DEFAULT_FALLBACK_ENDPOINT
    : normalized;
}

function isForbiddenEndpoint(endpoint: string): boolean {
  const normalized = endpoint.toLowerCase();
  return normalized.includes("baidubce.com") || normalized.includes("/anthropic/coding/");
}

function assertAllowedEndpoint(config: ResolvedProviderConfig, role: "primary" | "fallback"): void {
  if (isForbiddenEndpoint(config.endpoint)) {
    throw new Error(`${role} endpoint is disabled: baidu coding endpoint is not allowed`);
  }
}

/** Read env var, treating empty/whitespace-only as absent (returns null). */
function envStr(name: string): string | null {
  const v = process.env[name]?.trim();
  return v || null;
}

// ---- provider config resolution ----

function resolvePrimaryConfig(opts: CallLLMOptions): ResolvedProviderConfig {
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

  // openai or any other — treat as openai-compatible
  return {
    provider: "openai",
    endpoint: normalizeEndpoint(
      opts.endpoint ?? envStr("LLM_ENDPOINT") ?? DEFAULT_PRIMARY_ENDPOINT,
    ),
    model: opts.model ?? envStr("LLM_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.apiKey ?? envStr("LLM_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
  };
}

function resolveFallbackConfig(opts: CallLLMOptions): ResolvedProviderConfig | null {
  const envProvider = (opts.fallbackProvider ?? envStr("LLM_FALLBACK_PROVIDER")?.toLowerCase()) || null;
  // No fallback if explicitly disabled
  if (envProvider === "none" || envProvider === "off") return null;

  const provider = (envProvider || DEFAULT_FALLBACK_PROVIDER) as LLMProvider;

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_FALLBACK_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY")
        ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY"])
        ?? "",
    };
  }

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
      model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? "",
    };
  }

  // openai
  return {
    provider: "openai",
    endpoint: normalizeFallbackEndpoint(opts.fallbackEndpoint ?? envStr("LLM_FALLBACK_ENDPOINT")),
    model: opts.fallbackModel ?? envStr("LLM_FALLBACK_MODEL") ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.fallbackApiKey ?? envStr("LLM_FALLBACK_API_KEY") ?? envStr("OPENAI_API_KEY") ?? "",
  };
}

// ---- request body builders ----

function buildAnthropicBody(
  model: string,
  messages: LLMMessage[],
  maxTokens: number,
  temperature: number,
) {
  // Anthropic Messages API: system goes in top-level field, user/assistant in messages
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const chatMessages = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role, content: m.content }));

  return {
    model,
    max_tokens: maxTokens,
    temperature,
    thinking: { type: "disabled" },
    ...(system ? { system } : {}),
    messages: chatMessages,
  };
}

function buildMinimaxBody(
  model: string,
  messages: LLMMessage[],
  maxTokens: number,
  temperature: number,
) {
  return {
    model,
    messages,
    max_tokens: maxTokens,
    temperature,
  };
}

function isResponsesEndpoint(endpoint: string): boolean {
  return endpoint.toLowerCase().endsWith("/responses");
}

function buildOpenAIResponsesBody(
  model: string,
  messages: LLMMessage[],
  maxTokens: number,
  temperature: number,
) {
  return {
    model,
    input: messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
    max_output_tokens: maxTokens,
    temperature,
  };
}

// ---- response parsers ----

function parseAnthropicResponse(data: Record<string, unknown>): {
  content: string;
  inputTokens: number;
  outputTokens: number;
} {
  const blocks = Array.isArray(data.content) ? data.content : [];
  const text = blocks
    .filter((b: Record<string, unknown>) => b.type === "text")
    .map((b: Record<string, unknown>) => (typeof b.text === "string" ? b.text : ""))
    .join("");
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    content: text,
    inputTokens: Number(usage.input_tokens ?? 0),
    outputTokens: Number(usage.output_tokens ?? 0),
  };
}

function parseMinimaxResponse(data: Record<string, unknown>): {
  content: string;
  inputTokens: number;
  outputTokens: number;
} {
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const choiceText = choices
    .map((c: Record<string, unknown>) => {
      const msg = c.message as Record<string, unknown> | undefined;
      return typeof msg?.content === "string" ? msg.content : "";
    })
    .join("");
  const text = choiceText || (typeof data.reply === "string" ? data.reply : "");
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    content: text,
    inputTokens: Number(usage.total_tokens ?? usage.prompt_tokens ?? 0),
    outputTokens: Number(usage.completion_tokens ?? 0),
  };
}

function parseOpenAIResponse(data: Record<string, unknown>): {
  content: string;
  inputTokens: number;
  outputTokens: number;
} {
  if (typeof data.output_text === "string") {
    const usage = (data.usage ?? {}) as Record<string, unknown>;
    return {
      content: data.output_text,
      inputTokens: Number(usage.input_tokens ?? 0),
      outputTokens: Number(usage.output_tokens ?? 0),
    };
  }

  const output = Array.isArray(data.output) ? data.output : [];
  const responsesText = output
    .flatMap((item: Record<string, unknown>) => Array.isArray(item.content) ? item.content : [])
    .map((block: Record<string, unknown>) => {
      if (typeof block.text === "string") return block.text;
      if (typeof block.output_text === "string") return block.output_text;
      return "";
    })
    .join("");
  const choices = Array.isArray(data.choices) ? data.choices : [];
  const chatText = choices
    .map((c: Record<string, unknown>) => {
      const msg = c.message as Record<string, unknown> | undefined;
      return typeof msg?.content === "string" ? msg.content : "";
    })
    .join("");
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    content: responsesText || chatText,
    inputTokens: Number(usage.input_tokens ?? usage.prompt_tokens ?? 0),
    outputTokens: Number(usage.output_tokens ?? usage.completion_tokens ?? 0),
  };
}

function minimaxBusinessError(data: Record<string, unknown>): string | null {
  const baseResp = data.base_resp as Record<string, unknown> | undefined;
  if (!baseResp) return null;
  const statusCode = Number(baseResp.status_code ?? 0);
  if (!statusCode) return null;
  const statusMsg = typeof baseResp.status_msg === "string" ? baseResp.status_msg : "unknown";
  return `MiniMax business status ${statusCode}: ${statusMsg}`;
}

// ---- cost estimation ----

function estimateCost(provider: LLMProvider, inputTokens: number, outputTokens: number): number {
  if (provider === "minimax") {
    const inputPer1K = 0.001;
    const outputPer1K = 0.008;
    return (inputTokens / 1000) * inputPer1K + (outputTokens / 1000) * outputPer1K;
  }
  return 0;
}

// ---- usage recording ----

async function recordUsage(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cost: number,
  channelId: string | null | undefined,
): Promise<void> {
  try {
    await prisma.lLMUsage.create({
      data: {
        model,
        inputTokens,
        outputTokens,
        cost,
        channelId: channelId ?? null,
      },
    });
  } catch (error) {
    console.error("[llm] LLMUsage write failed:", error);
  }
}

// ---- fallback decision ----

function shouldFallback(error: string): boolean {
  const n = error.toLowerCase();
  return (
    n.includes("http 429") ||
    n.includes("http 401") ||
    n.includes("http 403") ||
    n.includes("http 500") ||
    n.includes("http 502") ||
    n.includes("http 503") ||
    n.includes("http 504") ||
    n.includes("unauthorized") ||
    n.includes("forbidden") ||
    n.includes("api key") ||
    n.includes("quota") ||
    n.includes("insufficient") ||
    n.includes("rate limit") ||
    n.includes("usage limit") ||
    n.includes("weekly usage") ||
    n.includes("business status 2056") ||
    n.includes("empty llm content") ||
    n.includes("余额") ||
    n.includes("超限") ||
    n.includes("timeout")
  );
}

// ---- single provider call (with 1 retry on 5xx) ----

async function callProvider(
  config: ResolvedProviderConfig,
  opts: CallLLMOptions,
): Promise<LLMResult> {
  const reqId = requestId("llm");
  const start = Date.now();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = opts.maxTokens ?? 2048;
  const temperature = opts.temperature ?? 0.3;
  let lastErr = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      logInfo("llm", "provider_call_start", {
        reqId,
        attempt: attempt + 1,
        provider: config.provider,
        model: config.model,
        endpoint: config.endpoint,
        purpose: opts.purpose ?? "unspecified",
        messageCount: opts.messages.length,
        maxTokens,
        timeoutMs,
      });
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      let body: string;

      if (config.provider === "anthropic") {
        headers["x-api-key"] = config.apiKey;
        headers["anthropic-version"] = "2023-06-01";
        body = JSON.stringify(
          buildAnthropicBody(config.model, opts.messages, maxTokens, temperature),
        );
      } else if (config.provider === "minimax") {
        headers["Authorization"] = `Bearer ${config.apiKey}`;
        body = JSON.stringify(
          buildMinimaxBody(config.model, opts.messages, maxTokens, temperature),
        );
      } else {
        // OpenAI-compatible fallback. Supports both Responses API and Chat Completions.
        headers["Authorization"] = `Bearer ${config.apiKey}`;
        body = JSON.stringify(
          isResponsesEndpoint(config.endpoint)
            ? buildOpenAIResponsesBody(config.model, opts.messages, maxTokens, temperature)
            : {
                model: config.model,
                messages: opts.messages,
                max_tokens: maxTokens,
                temperature,
              },
        );
      }

      const res = await fetch(config.endpoint, {
        method: "POST",
        headers,
        body,
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const respBody = await res.text().catch(() => "");
        lastErr = `HTTP ${res.status}: ${respBody.slice(0, 400)}`;
        logWarn("llm", "provider_call_http_error", {
          reqId,
          attempt: attempt + 1,
          provider: config.provider,
          model: config.model,
          status: res.status,
          bodyPreview: respBody.slice(0, 240),
          latencyMs: Date.now() - start,
        });
        if (res.status >= 500 && attempt === 0) continue;
        return {
          ok: false,
          error: lastErr,
          model: config.model,
          latencyMs: Date.now() - start,
          provider: config.provider,
        };
      }

      const data = await res.json() as Record<string, unknown>;
      if (config.provider === "minimax") {
        const businessError = minimaxBusinessError(data);
        if (businessError) {
          lastErr = businessError;
          logWarn("llm", "provider_call_business_error", {
            reqId,
            attempt: attempt + 1,
            provider: config.provider,
            model: config.model,
            error: businessError,
            responsePreview: JSON.stringify(data).slice(0, 320),
            latencyMs: Date.now() - start,
          });
          return {
            ok: false,
            error: businessError,
            model: config.model,
            latencyMs: Date.now() - start,
            provider: config.provider,
          };
        }
      }
      const parsed = config.provider === "anthropic"
        ? parseAnthropicResponse(data)
        : config.provider === "openai"
          ? parseOpenAIResponse(data)
          : parseMinimaxResponse(data);
      if (!parsed.content.trim()) {
        lastErr = "empty LLM content";
        logWarn("llm", "provider_call_empty_content", {
          reqId,
          attempt: attempt + 1,
          provider: config.provider,
          model: config.model,
          purpose: opts.purpose ?? "unspecified",
          responsePreview: JSON.stringify(data).slice(0, 320),
          latencyMs: Date.now() - start,
        });
        return {
          ok: false,
          error: lastErr,
          model: config.model,
          latencyMs: Date.now() - start,
          provider: config.provider,
        };
      }
      logInfo("llm", "provider_call_success", {
        reqId,
        provider: config.provider,
        model: config.model,
        purpose: opts.purpose ?? "unspecified",
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        contentLength: parsed.content.length,
        latencyMs: Date.now() - start,
      });

      await recordUsage(
        `${config.provider}:${config.model}`,
        parsed.inputTokens,
        parsed.outputTokens,
        estimateCost(config.provider, parsed.inputTokens, parsed.outputTokens),
        opts.channelId,
      );

      return {
        ok: true,
        content: parsed.content,
        inputTokens: parsed.inputTokens,
        outputTokens: parsed.outputTokens,
        cost: estimateCost(config.provider, parsed.inputTokens, parsed.outputTokens),
        model: config.model,
        latencyMs: Date.now() - start,
        provider: config.provider,
      };
    } catch (error) {
      clearTimeout(timer);
      lastErr = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      if (error instanceof Error && error.name === "AbortError") {
        lastErr = "timeout";
      }
      logError("llm", "provider_call_exception", error, {
        reqId,
        attempt: attempt + 1,
        provider: config.provider,
        model: config.model,
        purpose: opts.purpose ?? "unspecified",
        lastErr,
        latencyMs: Date.now() - start,
      });
    }
  }

  return {
    ok: false,
    error: lastErr || "unknown",
    model: config.model,
    latencyMs: Date.now() - start,
    provider: config.provider,
  };
}

// ---- public API ----

export async function callLLM(opts: CallLLMOptions): Promise<LLMResult> {
  let primary: ResolvedProviderConfig | null = null;
  let primaryConfigError: string | null = null;
  try {
    primary = resolvePrimaryConfig(opts);
    assertAllowedEndpoint(primary, "primary");
    if (!primary.apiKey) throw new Error("Primary API key not configured");
    logInfo("llm", "primary_resolved", {
      provider: primary.provider,
      model: primary.model,
      endpoint: primary.endpoint,
      purpose: opts.purpose ?? "unspecified",
    });
  } catch (error) {
    primaryConfigError = error instanceof Error ? error.message : String(error);
    logWarn("llm", "primary_unavailable", {
      purpose: opts.purpose ?? "unspecified",
      error: primaryConfigError,
    });
  }

  let primaryResult: LLMResult | null = null;
  if (primary) {
    primaryResult = await callProvider(primary, opts);
    if (primaryResult.ok) return primaryResult;
  }

  // Try fallback
  let fallback: ResolvedProviderConfig | null = null;
  try {
    fallback = resolveFallbackConfig(opts);
    if (fallback) assertAllowedEndpoint(fallback, "fallback");
  } catch (error) {
    logError("llm", "fallback_config_resolution_failed", error, {
      purpose: opts.purpose ?? "unspecified",
    });
  }

  // Skip fallback if same provider+model as primary (would just fail again)
  if (
    !fallback ||
    (primary && fallback.provider === primary.provider && fallback.model === primary.model)
  ) {
    if (primaryResult) return primaryResult;
    return {
      ok: false,
      error: primaryConfigError || "No LLM provider available",
      model: opts.model ?? process.env.LLM_MODEL ?? DEFAULT_PRIMARY_MODEL,
      latencyMs: 0,
      provider: (opts.provider ?? process.env.LLM_PROVIDER?.trim().toLowerCase() ?? DEFAULT_PRIMARY_PROVIDER) as LLMProvider,
    };
  }

  // Only fallback on retryable errors (429, timeout, quota) or if primary was unconfigured
  if (primaryResult && !shouldFallback(primaryResult.error) && !primaryConfigError) {
    logWarn("llm", "fallback_skipped_non_retryable", {
      purpose: opts.purpose ?? "unspecified",
      provider: primaryResult.provider,
      model: primaryResult.model,
      error: primaryResult.error,
    });
    return primaryResult;
  }

  if (fallback) {
    logInfo("llm", "fallback_attempt", {
      purpose: opts.purpose ?? "unspecified",
      provider: fallback.provider,
      model: fallback.model,
      endpoint: fallback.endpoint,
      primaryError: primaryResult?.ok === false ? primaryResult.error : primaryConfigError,
    });
  }
  const fallbackResult = await callProvider(fallback, opts);
  if (fallbackResult.ok) return fallbackResult;

  return {
    ...fallbackResult,
    error: primaryResult
      ? `primary(${primaryResult.provider}:${primaryResult.model}) failed: ${primaryResult.error}; fallback(${fallback.provider}:${fallback.model}) failed: ${fallbackResult.error}`
      : `primary unavailable: ${primaryConfigError}; fallback(${fallback.provider}:${fallback.model}) failed: ${fallbackResult.error}`,
  };
}

