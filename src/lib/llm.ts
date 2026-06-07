/**
 * llm.ts - 统一 LLM 调用层。
 *
 * 架构:
 *   callLLM(opts) → 自动选 primary provider → 失败时 fallback
 *
 * Provider 优先级:
 *   1. primary:   千帆 Anthropic 兼容 (glm-5.1) — 当前对话模型
 *   2. fallback:  MiniMax ChatCompletion (MiniMax-Text-01) — 原主模型降级为备用
 *
 * 切换方式:
 *   - 修改下方 DEFAULT_xxx 常量即可全局切换默认模型
 *   - 环境变量覆盖: LLM_PROVIDER / LLM_ENDPOINT / LLM_MODEL / LLM_API_KEY
 *   - 备用同理: LLM_FALLBACK_PROVIDER / LLM_FALLBACK_ENDPOINT / LLM_FALLBACK_MODEL / LLM_FALLBACK_API_KEY
 *   - 单次调用覆盖: callLLM({ provider, endpoint, model, apiKey })
 */

import { prisma } from "@/lib/db";

// ---- 默认 provider 配置 ----

const DEFAULT_PRIMARY_PROVIDER = "anthropic" as const;
const DEFAULT_PRIMARY_ENDPOINT = "https://qianfan.baidubce.com/anthropic/coding/v1/messages";
const DEFAULT_PRIMARY_MODEL = "glm-5.1";

const DEFAULT_FALLBACK_PROVIDER = "minimax" as const;
const DEFAULT_FALLBACK_ENDPOINT = "https://api.minimaxi.com/v1/text/chatcompletion_v2";
const DEFAULT_FALLBACK_MODEL = "MiniMax-Text-01";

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

// ---- provider config resolution ----

function resolvePrimaryConfig(opts: CallLLMOptions): ResolvedProviderConfig {
  const provider = (opts.provider
    ?? process.env.LLM_PROVIDER?.trim().toLowerCase()
    ?? DEFAULT_PRIMARY_PROVIDER) as LLMProvider;

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        opts.endpoint ?? process.env.LLM_ENDPOINT?.trim() ?? DEFAULT_PRIMARY_ENDPOINT,
      ),
      model: opts.model ?? process.env.LLM_MODEL?.trim() ?? DEFAULT_PRIMARY_MODEL,
      apiKey: opts.apiKey ?? process.env.LLM_API_KEY?.trim() ?? process.env.ANTHROPIC_AUTH_TOKEN?.trim() ?? "",
    };
  }

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        opts.endpoint ?? process.env.LLM_ENDPOINT?.trim() ?? DEFAULT_FALLBACK_ENDPOINT,
      ),
      model: opts.model ?? process.env.LLM_MODEL?.trim() ?? DEFAULT_FALLBACK_MODEL,
      apiKey: opts.apiKey ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) ?? "",
    };
  }

  // openai or any other — treat as openai-compatible
  return {
    provider: "openai",
    endpoint: normalizeEndpoint(
      opts.endpoint ?? process.env.LLM_ENDPOINT?.trim() ?? DEFAULT_PRIMARY_ENDPOINT,
    ),
    model: opts.model ?? process.env.LLM_MODEL?.trim() ?? DEFAULT_PRIMARY_MODEL,
    apiKey: opts.apiKey ?? process.env.LLM_API_KEY?.trim() ?? process.env.OPENAI_API_KEY?.trim() ?? "",
  };
}

function resolveFallbackConfig(opts: CallLLMOptions): ResolvedProviderConfig | null {
  const envProvider = process.env.LLM_FALLBACK_PROVIDER?.trim().toLowerCase();
  // No fallback if explicitly disabled
  if (envProvider === "none" || envProvider === "off") return null;

  const provider = (envProvider || DEFAULT_FALLBACK_PROVIDER) as LLMProvider;

  if (provider === "minimax") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_FALLBACK_ENDPOINT,
      ),
      model: process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_FALLBACK_MODEL,
      apiKey: process.env.LLM_FALLBACK_API_KEY?.trim()
        ?? firstNonEmpty(["MINIMAX_API_KEY", "MiniMax_API_KEY", "ANTHROPIC_AUTH_TOKEN"])
        ?? "",
    };
  }

  if (provider === "anthropic") {
    return {
      provider,
      endpoint: normalizeEndpoint(
        process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_PRIMARY_ENDPOINT,
      ),
      model: process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_PRIMARY_MODEL,
      apiKey: process.env.LLM_FALLBACK_API_KEY?.trim() ?? process.env.ANTHROPIC_AUTH_TOKEN?.trim() ?? "",
    };
  }

  // openai
  return {
    provider: "openai",
    endpoint: normalizeEndpoint(
      process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_PRIMARY_ENDPOINT,
    ),
    model: process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_PRIMARY_MODEL,
    apiKey: process.env.LLM_FALLBACK_API_KEY?.trim() ?? process.env.OPENAI_API_KEY?.trim() ?? "",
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
  const text = choices
    .map((c: Record<string, unknown>) => {
      const msg = c.message as Record<string, unknown> | undefined;
      return typeof msg?.content === "string" ? msg.content : "";
    })
    .join("");
  const usage = (data.usage ?? {}) as Record<string, unknown>;
  return {
    content: text,
    inputTokens: Number(usage.total_tokens ?? usage.prompt_tokens ?? 0),
    outputTokens: Number(usage.completion_tokens ?? 0),
  };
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
    n.includes("quota") ||
    n.includes("insufficient") ||
    n.includes("rate limit") ||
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
  const start = Date.now();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = opts.maxTokens ?? 2048;
  const temperature = opts.temperature ?? 0.3;
  let lastErr = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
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
        // openai-compatible (chat completions)
        headers["Authorization"] = `Bearer ${config.apiKey}`;
        body = JSON.stringify({
          model: config.model,
          messages: opts.messages,
          max_tokens: maxTokens,
          temperature,
        });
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
      const parsed = config.provider === "anthropic"
        ? parseAnthropicResponse(data)
        : parseMinimaxResponse(data);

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
    if (!primary.apiKey) throw new Error("Primary API key not configured");
  } catch (error) {
    primaryConfigError = error instanceof Error ? error.message : String(error);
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
  } catch (error) {
    console.error("[llm] fallback config resolution failed:", error);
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
    return primaryResult;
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
