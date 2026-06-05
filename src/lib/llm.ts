import { prisma } from "@/lib/db";

const DEFAULT_TIMEOUT_MS = 60_000;
const DEFAULT_MINIMAX_ENDPOINT = "https://api.minimaxi.com/v1/text/chatcompletion_v2";
const DEFAULT_MINIMAX_MODEL = "MiniMax-Text-01";
const DEFAULT_OPENAI_ENDPOINT = "https://api.openai.com/v1/responses";
const DEFAULT_OPENAI_MODEL = "gpt-5.5";

const MINIMAX_KEY_ENV_NAMES = [
  "MINIMAX_API_KEY",
  "MiniMax_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
] as const;

type LLMProvider = "minimax" | "openai";

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface CallLLMOptions {
  messages: LLMMessage[];
  model?: string;
  endpoint?: string;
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
  mode?: "openai-responses" | "openai-compatible-chat";
}

interface OpenAIResponseContentPart {
  text?: string;
  content?: string;
}

interface OpenAIResponseOutputItem {
  type?: string;
  content?: OpenAIResponseContentPart[];
}

interface OpenAIResponsePayload {
  output_text?: string;
  output?: OpenAIResponseOutputItem[];
}

function normalizeEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, "");
}

function isOpenAIResponsesEndpoint(endpoint: string): boolean {
  return normalizeEndpoint(endpoint).endsWith("/responses");
}

function withDefaultOpenAIPath(endpoint: string, mode: "responses" | "chat"): string {
  const normalized = normalizeEndpoint(endpoint);
  if (normalized.endsWith("/responses") || normalized.endsWith("/chat/completions")) {
    return normalized;
  }
  return mode === "responses"
    ? `${normalized}/v1/responses`
    : `${normalized}/v1/chat/completions`;
}

function firstNonEmpty(names: readonly string[]): string | null {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return null;
}

function parseProvider(value: string | undefined, fallback: LLMProvider): LLMProvider {
  if (!value) return fallback;
  return value.trim().toLowerCase() === "openai" ? "openai" : "minimax";
}

function getMinimaxApiKey(): string {
  const key = firstNonEmpty(MINIMAX_KEY_ENV_NAMES);
  if (key) return key;
  throw new Error(`MiniMax API key not set. Set one of: ${MINIMAX_KEY_ENV_NAMES.join(", ")}`);
}

function getOpenAIApiKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim();
  if (key) return key;
  throw new Error("OpenAI API key not set. Set OPENAI_API_KEY.");
}

function resolveProviderConfig(kind: "primary" | "fallback", opts: CallLLMOptions): ResolvedProviderConfig | null {
  if (kind === "primary") {
    const provider = parseProvider(process.env.LLM_PROVIDER, "minimax");
    if (provider === "openai") {
      return {
        provider,
        endpoint: withDefaultOpenAIPath(
          opts.endpoint ?? process.env.LLM_ENDPOINT ?? DEFAULT_OPENAI_ENDPOINT,
          "responses",
        ),
        model: opts.model ?? process.env.LLM_MODEL ?? DEFAULT_OPENAI_MODEL,
        apiKey: getOpenAIApiKey(),
        mode: isOpenAIResponsesEndpoint(
          withDefaultOpenAIPath(
            opts.endpoint ?? process.env.LLM_ENDPOINT ?? DEFAULT_OPENAI_ENDPOINT,
            "responses",
          ),
        )
          ? "openai-responses"
          : "openai-compatible-chat",
      };
    }
    return {
      provider,
      endpoint: normalizeEndpoint(opts.endpoint ?? process.env.LLM_ENDPOINT ?? DEFAULT_MINIMAX_ENDPOINT),
      model: opts.model ?? process.env.LLM_MODEL ?? DEFAULT_MINIMAX_MODEL,
      apiKey: getMinimaxApiKey(),
    };
  }

  const fallbackProviderEnv = process.env.LLM_FALLBACK_PROVIDER?.trim();
  if (!fallbackProviderEnv) return null;
  const provider = parseProvider(fallbackProviderEnv, "openai");
  if (provider === "openai") {
    return {
      provider,
      endpoint: withDefaultOpenAIPath(
        process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_OPENAI_ENDPOINT,
        "responses",
      ),
      model: process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
      apiKey: getOpenAIApiKey(),
      mode: isOpenAIResponsesEndpoint(
        withDefaultOpenAIPath(
          process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_OPENAI_ENDPOINT,
          "responses",
        ),
      )
        ? "openai-responses"
        : "openai-compatible-chat",
    };
  }
  return {
    provider,
    endpoint: normalizeEndpoint(process.env.LLM_FALLBACK_ENDPOINT?.trim() || DEFAULT_MINIMAX_ENDPOINT),
    model: process.env.LLM_FALLBACK_MODEL?.trim() || DEFAULT_MINIMAX_MODEL,
    apiKey: getMinimaxApiKey(),
  };
}

function estimateCost(provider: LLMProvider, inputTokens: number, outputTokens: number): number {
  if (provider === "minimax") {
    const inputPer1K = 0.001;
    const outputPer1K = 0.008;
    return (inputTokens / 1000) * inputPer1K + (outputTokens / 1000) * outputPer1K;
  }
  return 0;
}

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

function shouldFallback(error: string): boolean {
  const normalized = error.toLowerCase();
  return (
    normalized.includes("http 429") ||
    normalized.includes("quota") ||
    normalized.includes("insufficient") ||
    normalized.includes("rate limit") ||
    normalized.includes("余额") ||
    normalized.includes("超限") ||
    normalized.includes("timeout")
  );
}

function buildRequestBody(
  provider: LLMProvider,
  model: string,
  messages: LLMMessage[],
  maxTokens: number,
  temperature: number,
  mode?: ResolvedProviderConfig["mode"],
) {
  if (provider === "openai") {
    if (mode === "openai-compatible-chat") {
      return {
        model,
        messages,
        max_tokens: maxTokens,
        temperature,
      };
    }

    return {
      model,
      input: messages.map((message) => ({
        role: message.role === "system" ? "developer" : message.role,
        content: [
          {
            type: "input_text",
            text: message.content,
          },
        ],
      })),
      max_output_tokens: maxTokens,
      temperature,
    };
  }

  return {
    model,
    messages,
    max_tokens: maxTokens,
    temperature,
  };
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") return item;
        if (item && typeof item === "object" && "text" in item && typeof item.text === "string") {
          return item.text;
        }
        return "";
      })
      .join("");
  }
  return JSON.stringify(content ?? "");
}

function extractResponseOutputText(data: OpenAIResponsePayload): string {
  if (typeof data?.output_text === "string" && data.output_text.length > 0) {
    return data.output_text;
  }

  const output = Array.isArray(data?.output) ? data.output : [];
  return output
    .filter((item) => item?.type === "message")
    .flatMap((item) => (Array.isArray(item.content) ? item.content : []))
    .map((part) => {
      if (typeof part?.text === "string") return part.text;
      if (typeof part?.content === "string") return part.content;
      return "";
    })
    .join("");
}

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
      const res = await fetch(config.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          buildRequestBody(config.provider, config.model, opts.messages, maxTokens, temperature, config.mode),
        ),
        signal: ctrl.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        lastErr = `HTTP ${res.status}: ${body.slice(0, 400)}`;
        if (res.status >= 500 && attempt === 0) continue;
        return {
          ok: false,
          error: lastErr,
          model: config.model,
          latencyMs: Date.now() - start,
          provider: config.provider,
        };
      }

      const data = await res.json();
      const content = config.provider === "openai" && config.mode === "openai-responses"
        ? extractResponseOutputText(data)
        : extractTextContent(data?.choices?.[0]?.message?.content ?? "");
      const usage = data?.usage ?? {};
      const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0);
      const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens ?? 0);
      const cost = estimateCost(config.provider, inputTokens, outputTokens);

      await recordUsage(
        `${config.provider}:${config.model}`,
        inputTokens,
        outputTokens,
        cost,
        opts.channelId,
      );

      return {
        ok: true,
        content,
        inputTokens,
        outputTokens,
        cost,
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

export async function callLLM(opts: CallLLMOptions): Promise<LLMResult> {
  let primary: ResolvedProviderConfig | null = null;
  let primaryConfigError: string | null = null;
  try {
    primary = resolveProviderConfig("primary", opts)!;
  } catch (error) {
    primaryConfigError = error instanceof Error ? error.message : String(error);
  }

  let primaryResult: LLMResult | null = null;
  if (primary) {
    primaryResult = await callProvider(primary, opts);
    if (primaryResult.ok) return primaryResult;
  }

  let fallback: ResolvedProviderConfig | null = null;
  try {
    fallback = resolveProviderConfig("fallback", opts);
  } catch (error) {
    console.error("[llm] fallback config resolution failed:", error);
  }

  if (
    !fallback ||
    (primary && fallback.provider === primary.provider && fallback.model === primary.model)
  ) {
    if (primaryResult) return primaryResult;
    return {
      ok: false,
      error: primaryConfigError || "No LLM provider available",
      model: opts.model ?? process.env.LLM_MODEL ?? DEFAULT_MINIMAX_MODEL,
      latencyMs: 0,
      provider: parseProvider(process.env.LLM_PROVIDER, "minimax"),
    };
  }

  if (primaryResult && !shouldFallback(primaryResult.error) && !primaryConfigError) {
    return primaryResult;
  }

  const fallbackResult = await callProvider(fallback, opts);
  if (fallbackResult.ok) return fallbackResult;

  return {
    ...fallbackResult,
    error: primaryResult
      ? `primary failed: ${primaryResult.error}; fallback failed: ${fallbackResult.error}`
      : `primary unavailable: ${primaryConfigError}; fallback failed: ${fallbackResult.error}`,
  };
}
