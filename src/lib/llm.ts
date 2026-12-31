/**
 * llm.ts - unified LLM call layer.
 *
 * Default provider order:
 *   1. primary: anytokens OpenAI-compatible endpoint
 *   2. first fallback: asiai OpenAI-compatible endpoint
 *   3. second fallback: optional extra provider
 *
 * Baidu/Qianfan coding endpoints are explicitly blocked at runtime.
 */
import { assertAllowedEndpoint, DEFAULT_PRIMARY_MODEL, DEFAULT_PRIMARY_PROVIDER, DEFAULT_TIMEOUT_MS, resolveFallbackConfigs, resolvePrimaryConfig } from "@/lib/llm-config";
import { getRedisClient } from "@/lib/cache";
import { shouldFallback } from "@/lib/llm-fallback";
import { buildAnthropicBody, buildMinimaxBody, buildOpenAIResponsesBody, isResponsesEndpoint, minimaxBusinessError, parseAnthropicResponse, parseMinimaxResponse, parseOpenAIResponse, responseHasThinkingOnly } from "@/lib/llm-protocol";
import { logError, logInfo, logWarn, requestId } from "@/lib/server-log";
import { estimateCost, recordUsage } from "@/lib/llm-usage";
import type { CallLLMOptions, LLMProvider, LLMResult, ResolvedProviderConfig } from "@/lib/llm-types";

export type { CallLLMOptions, LLMError, LLMMessage, LLMProvider, LLMResult, LLMSuccess } from "@/lib/llm-types";

const DEFAULT_NON_RESPONSES_MAX_TOKENS = 2048;
const DEFAULT_ANTHROPIC_MAX_TOKENS = 4096;
/** Long cooldown: a model the provider says is gone (404/model_unavailable). */
const MODEL_POOL_COOLDOWN_MS = 6 * 60 * 60 * 1000;
/**
 * Short cooldown: a transient retryable error (timeout, 5xx, empty body). One
 * slow response must not bench a fallback model for 6 hours - that is what
 * starved the pool and made the daily archive / digest run long-tail failures.
 */
const MODEL_POOL_TRANSIENT_COOLDOWN_MS = 5 * 60 * 1000;
const MODEL_POOL_DISABLE_MS = 365 * 24 * 60 * 60 * 1000;
const MODEL_POOL_DISABLE_REDIS_PREFIX = "llm:model_disabled:";

/**
 * 思考吃光预算时，重试用的输出预算。
 *
 * 模型只返回了 thinking 块、正文是空的 —— 这说明 max_tokens 不够，
 * 不是模型坏了。加预算重试一次，比直接失败划算。
 */
const EMPTY_CONTENT_RETRY_MAX_TOKENS = 8192;

/**
 * 主路鉴权失败的短时熔断（#140）。
 *
 * 生产的主路 key 失效时，每次 LLM 调用都要先撞一次 401（约 0.3 秒）再回落 ——
 * 一次盘中汇总有几十上百个调用，光白撞就吃掉不少预算。鉴权失败不是瞬时故障：
 * key 不会在几秒内自己变好，所以在冷却期内直接跳过主路走回退。
 * 冷却只记在**进程内**且只按主路配置（provider+endpoint+key 指纹）隔离，
 * 不进 Redis、不影响 callSingleProvider 的其它调用方（如 llm-compare）。
 */
const PRIMARY_AUTH_COOLDOWN_MS = 10 * 60 * 1000;
const primaryAuthCooldownUntil = new Map<string, number>();

const modelCooldownUntil = new Map<string, number>();

/** 主路熔断的键：同一 endpoint + 同一把 key 才共享冷却；换了 key 立刻重新试探。 */
function primaryAuthBreakerKey(config: ResolvedProviderConfig): string {
  // 只用 key 的长度和首尾做指纹，避免把明文 key 放进内存 Map 的键里被日志/堆转储带出。
  const key = config.apiKey;
  const fingerprint = key ? `${key.length}:${key.slice(0, 4)}..${key.slice(-4)}` : "none";
  return `${config.provider}::${config.endpoint}::${config.model}::${fingerprint}`;
}

function isPrimaryInAuthCooldown(config: ResolvedProviderConfig): boolean {
  const until = primaryAuthCooldownUntil.get(primaryAuthBreakerKey(config));
  return until !== undefined && until > Date.now();
}

function tripPrimaryAuthBreaker(config: ResolvedProviderConfig): void {
  primaryAuthCooldownUntil.set(primaryAuthBreakerKey(config), Date.now() + PRIMARY_AUTH_COOLDOWN_MS);
}

/** 测试用：清掉主路熔断状态。 */
export function resetPrimaryAuthBreakerForTests(): void {
  primaryAuthCooldownUntil.clear();
}

function normalizeExplicitMaxTokens(maxTokens: number | undefined): number | null {
  if (typeof maxTokens !== "number" || !Number.isFinite(maxTokens)) return null;
  const normalized = Math.floor(maxTokens);
  return normalized > 0 ? normalized : null;
}

function resolveRequestMaxTokens(
  config: ResolvedProviderConfig,
  explicitMaxTokens: number | null,
): number | null {
  if (explicitMaxTokens !== null) return explicitMaxTokens;
  if (config.provider === "anthropic") return DEFAULT_ANTHROPIC_MAX_TOKENS;
  if (config.provider === "minimax") return DEFAULT_NON_RESPONSES_MAX_TOKENS;
  if (isResponsesEndpoint(config.endpoint)) return null;
  return DEFAULT_NON_RESPONSES_MAX_TOKENS;
}

function modelCooldownKey(config: ResolvedProviderConfig, model: string): string {
  return `${config.provider}::${config.endpoint}::${model}`;
}

function isQuotaExhaustedError(error: string): boolean {
  const lower = error.toLowerCase();
  return lower.includes("allocationquota.freetieronly")
    || lower.includes("free quota has been exhausted")
    || lower.includes("quota exhausted")
    || lower.includes("quota exceeded")
    || (lower.includes("accessdenied") && lower.includes("free tier"))
    || (lower.includes("accessdenied") && lower.includes("payment information"));
}

function isModelUnavailableError(error: string): boolean {
  const lower = error.toLowerCase();
  return lower.includes("model unavailable")
    || lower.includes("model is unavailable")
    || lower.includes("model_not_found")
    || lower.includes("model not found")
    // 上游把模型下架时的原话是 "The model X is no longer available. (2069)"。
    // 之前匹配不到，模型被下架后每次调用都要白撞一次，从不进入冷却。
    || lower.includes("no longer available");
}

function isProviderAuthError(error: string): boolean {
  const lower = error.toLowerCase();
  return lower.includes("invalidapikey")
    || lower.includes("invalid api key")
    || lower.includes("incorrect api key")
    || lower.includes("incorrect apikey")
    || lower.includes("api key provided")
    || lower.includes("unauthorized")
    || (lower.includes("http 401") && lower.includes("api key"));
}

function persistentDisableKey(config: ResolvedProviderConfig, model: string): string {
  return `${MODEL_POOL_DISABLE_REDIS_PREFIX}${modelCooldownKey(config, model)}`;
}

async function disabledModelsForConfig(config: ResolvedProviderConfig, pool: string[]): Promise<Set<string>> {
  const disabled = new Set<string>();
  const redis = getRedisClient();
  if (!redis || pool.length === 0) return disabled;

  try {
    const keys = pool.map((model) => persistentDisableKey(config, model));
    const values = await redis.mget(...keys);
    values.forEach((value, index) => {
      if (value) disabled.add(pool[index]);
    });
  } catch (error) {
    logWarn("llm", "model_pool_persistent_disable_read_failed", {
      provider: config.provider,
      endpoint: config.endpoint,
      model: config.model,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  return disabled;
}

async function availableModelsForConfig(config: ResolvedProviderConfig): Promise<string[]> {
  const pool = Array.isArray(config.modelPool) && config.modelPool.length > 0
    ? config.modelPool
    : [config.model];
  const now = Date.now();
  const persistentlyDisabled = await disabledModelsForConfig(config, pool);
  const available = pool.filter((model) => {
    const until = modelCooldownUntil.get(modelCooldownKey(config, model));
    return (!until || until <= now) && !persistentlyDisabled.has(model);
  });
  return available;
}

function withModel(config: ResolvedProviderConfig, model: string): ResolvedProviderConfig {
  return {
    ...config,
    model,
  };
}

function markModelCooling(
  config: ResolvedProviderConfig,
  model: string,
  cooldownMs: number = MODEL_POOL_COOLDOWN_MS,
): void {
  modelCooldownUntil.set(modelCooldownKey(config, model), Date.now() + cooldownMs);
}

function disableModel(config: ResolvedProviderConfig, model: string): void {
  modelCooldownUntil.set(modelCooldownKey(config, model), Date.now() + MODEL_POOL_DISABLE_MS);
}

async function persistDisabledModel(config: ResolvedProviderConfig, model: string, reason: string): Promise<void> {
  disableModel(config, model);
  const redis = getRedisClient();
  if (!redis) return;

  try {
    await redis.set(
      persistentDisableKey(config, model),
      JSON.stringify({
        provider: config.provider,
        endpoint: config.endpoint,
        model,
        reason,
        disabledAt: new Date().toISOString(),
      }),
    );
  } catch (error) {
    logWarn("llm", "model_pool_persistent_disable_write_failed", {
      provider: config.provider,
      endpoint: config.endpoint,
      model,
      reason,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// ---- single provider call (with 1 retry on 5xx) ----

async function callProvider(
  config: ResolvedProviderConfig,
  opts: CallLLMOptions,
): Promise<LLMResult> {
  const reqId = requestId("llm");
  const start = Date.now();
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const explicitMaxTokens = normalizeExplicitMaxTokens(opts.maxTokens);
  const maxTokens = resolveRequestMaxTokens(config, explicitMaxTokens);
  // 每次尝试实际用的预算 —— 思考吃光预算时会临时调大再试一次。
  let requestMaxTokens = maxTokens;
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
        maxTokens: requestMaxTokens ?? "provider_default",
        timeoutMs,
      });
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      let body: string;

      if (config.provider === "anthropic") {
        headers["x-api-key"] = config.apiKey;
        headers["anthropic-version"] = "2023-06-01";
        body = JSON.stringify(
          buildAnthropicBody(config.model, opts.messages, requestMaxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS, temperature),
        );
      } else if (config.provider === "minimax") {
        headers["Authorization"] = `Bearer ${config.apiKey}`;
        body = JSON.stringify(
          buildMinimaxBody(config.model, opts.messages, requestMaxTokens ?? DEFAULT_NON_RESPONSES_MAX_TOKENS, temperature),
        );
      } else {
        // OpenAI-compatible fallback. Supports both Responses API and Chat Completions.
        headers["Authorization"] = `Bearer ${config.apiKey}`;
        body = JSON.stringify(
          isResponsesEndpoint(config.endpoint)
            ? buildOpenAIResponsesBody(config.model, opts.messages, requestMaxTokens, temperature)
            : {
                model: config.model,
                messages: opts.messages,
                ...(typeof requestMaxTokens === "number" ? { max_tokens: requestMaxTokens } : {}),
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
        // 响应里只有思考、没有正文 —— 预算被思考吃光了。
        // M3.1 这类强制自适应思考的模型，思考和正文共用 max_tokens，
        // 预算给小了正文就是空的（智库研报摘要连着 24 次死在这儿）。
        // 加预算再试一次，别让整个调用就这么废了。
        const thinkingOnly = responseHasThinkingOnly(data, config.provider);
        const currentBudget = requestMaxTokens ?? DEFAULT_ANTHROPIC_MAX_TOKENS;
        if (
          thinkingOnly &&
          attempt === 0 &&
          currentBudget < EMPTY_CONTENT_RETRY_MAX_TOKENS
        ) {
          // 翻倍再试 —— 只比原来多一点点没有意义，
          // 思考吃掉 8000 的情况下给 8192 还是会被吃光。
          requestMaxTokens = Math.max(
            currentBudget * 2,
            EMPTY_CONTENT_RETRY_MAX_TOKENS,
          );
          logWarn("llm", "provider_call_empty_content_retry_with_more_tokens", {
            reqId,
            provider: config.provider,
            model: config.model,
            purpose: opts.purpose ?? "unspecified",
            fromMaxTokens: currentBudget,
            toMaxTokens: requestMaxTokens,
            latencyMs: Date.now() - start,
          });
          continue;
        }
        logWarn("llm", "provider_call_empty_content", {
          reqId,
          attempt: attempt + 1,
          provider: config.provider,
          model: config.model,
          purpose: opts.purpose ?? "unspecified",
          thinkingOnly,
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

export async function callSingleProvider(
  config: ResolvedProviderConfig,
  opts: CallLLMOptions,
): Promise<LLMResult> {
  try {
    assertAllowedEndpoint(config, "primary");
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      model: config.model,
      latencyMs: 0,
      provider: config.provider,
    };
  }

  if (!config.apiKey) {
    return {
      ok: false,
      error: "Provider API key not configured",
      model: config.model,
      latencyMs: 0,
      provider: config.provider,
    };
  }

  const models = await availableModelsForConfig(config);
  let lastResult: LLMResult | null = null;

  for (const model of models) {
    const attemptConfig = withModel(config, model);
    const result = await callProvider(attemptConfig, opts);
    if (result.ok) return result;
    lastResult = result;

    if (isQuotaExhaustedError(result.error)) {
      await persistDisabledModel(config, model, result.error);
      logWarn("llm", "model_pool_model_disabled", {
        provider: config.provider,
        endpoint: config.endpoint,
        model,
        purpose: opts.purpose ?? "unspecified",
        reason: "quota_exhausted",
        disableMs: MODEL_POOL_DISABLE_MS,
        persistent: true,
      });
      continue;
    }

    if (isProviderAuthError(result.error)) {
      logWarn("llm", "provider_auth_failed", {
        provider: config.provider,
        endpoint: config.endpoint,
        model,
        purpose: opts.purpose ?? "unspecified",
        error: result.error,
      });
      return result;
    }

    if (isModelUnavailableError(result.error)) {
      markModelCooling(config, model);
      logWarn("llm", "model_pool_model_cooled", {
        provider: config.provider,
        endpoint: config.endpoint,
        model,
        purpose: opts.purpose ?? "unspecified",
        reason: "model_unavailable",
        cooldownMs: MODEL_POOL_COOLDOWN_MS,
      });
      continue;
    }

    // A model-level outage (502/503, timeout, empty body, etc.) is not proof
    // that the provider or the other models in this pool are down. Keep
    // walking the configured pool before callLLM gives up on the provider.
    if (models.length > 1 && shouldFallback(result.error)) {
      markModelCooling(config, model, MODEL_POOL_TRANSIENT_COOLDOWN_MS);
      logWarn("llm", "model_pool_model_cooled", {
        provider: config.provider,
        endpoint: config.endpoint,
        model,
        purpose: opts.purpose ?? "unspecified",
        reason: "retryable_model_error",
        cooldownMs: MODEL_POOL_TRANSIENT_COOLDOWN_MS,
      });
      continue;
    }

    return result;
  }

  return lastResult ?? {
    ok: false,
    error: "No model available in provider pool",
    model: config.model,
    latencyMs: 0,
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
  let primarySkippedByBreaker = false;
  if (primary && isPrimaryInAuthCooldown(primary)) {
    // 鉴权失败的冷却期内直接走回退，不再每次先打一次主路（#140）。
    primarySkippedByBreaker = true;
    logInfo("llm", "primary_skipped_auth_cooldown", {
      provider: primary.provider,
      model: primary.model,
      endpoint: primary.endpoint,
      purpose: opts.purpose ?? "unspecified",
      cooldownMs: PRIMARY_AUTH_COOLDOWN_MS,
    });
  } else if (primary) {
    primaryResult = await callSingleProvider(primary, opts);
    if (primaryResult.ok) return primaryResult;
    if (isProviderAuthError(primaryResult.error)) {
      tripPrimaryAuthBreaker(primary);
      logWarn("llm", "primary_auth_breaker_tripped", {
        provider: primary.provider,
        model: primaryResult.model,
        endpoint: primary.endpoint,
        purpose: opts.purpose ?? "unspecified",
        error: primaryResult.error,
        cooldownMs: PRIMARY_AUTH_COOLDOWN_MS,
      });
    }
  }

  // Try fallbacks in priority order.
  let fallbacks: ResolvedProviderConfig[] = [];
  try {
    fallbacks = resolveFallbackConfigs();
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

  // Only fallback on retryable errors (429, timeout, quota) or if primary was unconfigured.
  // When the breaker skipped the primary there is no result to inspect; go straight to fallback.
  if (primaryResult && !shouldFallback(primaryResult.error) && !primaryConfigError && !primarySkippedByBreaker) {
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
    const fallbackResult = await callSingleProvider(fallback, opts);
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
      : primarySkippedByBreaker && primary
        ? `primary skipped (auth cooldown); ${failures.join("; ")}`
        : `primary unavailable: ${primaryConfigError}; ${failures.join("; ")}`,
  };
}

