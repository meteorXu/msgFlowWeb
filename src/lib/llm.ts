/**
 * llm.ts - unified LLM call layer.
 *
 * Default provider order:
 *   1. primary: MiniMax ChatCompletion (MiniMax-Text-01)
 *   2. first fallback: current-conversation OpenAI-compatible endpoint
 *   3. second fallback: previously configured OpenAI-compatible endpoint
 *
 * Baidu/Qianfan coding endpoints are explicitly blocked at runtime.
 */
import { assertAllowedEndpoint, DEFAULT_PRIMARY_MODEL, DEFAULT_PRIMARY_PROVIDER, DEFAULT_TIMEOUT_MS, resolveFallbackConfigs, resolvePrimaryConfig } from "@/lib/llm-config";
import { shouldFallback } from "@/lib/llm-fallback";
import { buildAnthropicBody, buildMinimaxBody, buildOpenAIResponsesBody, isResponsesEndpoint, minimaxBusinessError, parseAnthropicResponse, parseMinimaxResponse, parseOpenAIResponse } from "@/lib/llm-protocol";
import { logError, logInfo, logWarn, requestId } from "@/lib/server-log";
import { estimateCost, recordUsage } from "@/lib/llm-usage";
import type { CallLLMOptions, LLMProvider, LLMResult, ResolvedProviderConfig } from "@/lib/llm-types";

export type { CallLLMOptions, LLMError, LLMMessage, LLMProvider, LLMResult, LLMSuccess } from "@/lib/llm-types";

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

  // Try fallbacks in priority order: current conversation LLM, then legacy fallback.
  let fallbacks: ResolvedProviderConfig[] = [];
  try {
    fallbacks = resolveFallbackConfigs(opts);
    for (const fallback of fallbacks) assertAllowedEndpoint(fallback, "fallback");
  } catch (error) {
    logError("llm", "fallback_config_resolution_failed", error, {
      purpose: opts.purpose ?? "unspecified",
    });
  }

  fallbacks = fallbacks.filter((fallback) => !primary
    || fallback.provider !== primary.provider
    || fallback.model !== primary.model
    || fallback.endpoint !== primary.endpoint);

  if (fallbacks.length === 0) {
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

  const failures: string[] = [];
  for (const [index, fallback] of fallbacks.entries()) {
    logInfo("llm", "fallback_attempt", {
      purpose: opts.purpose ?? "unspecified",
      rank: index + 1,
      provider: fallback.provider,
      model: fallback.model,
      endpoint: fallback.endpoint,
      primaryError: primaryResult?.ok === false ? primaryResult.error : primaryConfigError,
    });
    const fallbackResult = await callProvider(fallback, opts);
    if (fallbackResult.ok) return fallbackResult;

    failures.push(`fallback${index + 1}(${fallback.provider}:${fallback.model}) failed: ${fallbackResult.error}`);
  }

  const lastFallback = fallbacks[fallbacks.length - 1];
  return {
    ok: false,
    model: lastFallback.model,
    provider: lastFallback.provider,
    latencyMs: 0,
    error: primaryResult
      ? `primary(${primaryResult.provider}:${primaryResult.model}) failed: ${primaryResult.error}; ${failures.join("; ")}`
      : `primary unavailable: ${primaryConfigError}; ${failures.join("; ")}`,
  };
}

