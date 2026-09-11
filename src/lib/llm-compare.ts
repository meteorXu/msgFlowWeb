import { callLLM, callSingleProvider, type CallLLMOptions, type LLMResult } from "@/lib/llm";
import type { ResolvedProviderConfig } from "@/lib/llm-types";
import { logInfo } from "@/lib/server-log";

const DEFAULT_COMPARE_PROVIDER = "openai" as const;
const DEFAULT_COMPARE_ENDPOINT = "https://api.siliconflow.cn/v1/chat/completions";
const DEFAULT_COMPARE_MODEL = "Qwen/Qwen3-8B";
const DEFAULT_ANTHROPIC_COMPARE_MAX_TOKENS = 4096;

function envStr(name: string): string | null {
  const value = process.env[name]?.trim();
  return value || null;
}

export interface SummaryCompareProviderResult {
  label: "baseline" | "candidate";
  provider: string;
  model: string;
  endpoint?: string;
  ok: boolean;
  content?: string;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  cost?: number;
  latencyMs: number;
}

export interface SummaryCompareResult {
  purpose: string;
  baseline: SummaryCompareProviderResult;
  candidate: SummaryCompareProviderResult | null;
}

export function resolveSummaryCompareMaxTokens(config: ResolvedProviderConfig): number | null {
  const raw = envStr("LLM_COMPARE_MAX_TOKENS");
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return Math.floor(parsed);
  }
  return config.provider === "anthropic" ? DEFAULT_ANTHROPIC_COMPARE_MAX_TOKENS : null;
}

export function resolveSummaryCompareConfig(): ResolvedProviderConfig | null {
  const apiKey = envStr("LLM_COMPARE_API_KEY");
  if (!apiKey) return null;
  return {
    provider: DEFAULT_COMPARE_PROVIDER,
    endpoint: envStr("LLM_COMPARE_ENDPOINT") ?? DEFAULT_COMPARE_ENDPOINT,
    model: envStr("LLM_COMPARE_MODEL") ?? DEFAULT_COMPARE_MODEL,
    apiKey,
  };
}

function formatResult(
  label: "baseline" | "candidate",
  endpoint: string | undefined,
  result: LLMResult,
): SummaryCompareProviderResult {
  if (!result.ok) {
    return {
      label,
      provider: result.provider,
      model: result.model,
      endpoint,
      ok: false,
      error: result.error,
      latencyMs: result.latencyMs,
    };
  }

  return {
    label,
    provider: result.provider,
    model: result.model,
    endpoint,
    ok: true,
    content: result.content,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cost: result.cost,
    latencyMs: result.latencyMs,
  };
}

export async function compareSummaryModels(
  opts: CallLLMOptions,
): Promise<SummaryCompareResult> {
  const purpose = opts.purpose ?? "summary_compare";
  const baselineRaw = await callLLM({
    ...opts,
    purpose: `${purpose}:baseline`,
  });
  const baseline = formatResult("baseline", undefined, baselineRaw);

  const candidateConfig = resolveSummaryCompareConfig();
  if (!candidateConfig) {
    return {
      purpose,
      baseline,
      candidate: null,
    };
  }

  const candidateMaxTokens = opts.maxTokens ?? resolveSummaryCompareMaxTokens(candidateConfig) ?? undefined;
  const candidateRaw = await callSingleProvider(candidateConfig, {
    ...opts,
    ...(candidateMaxTokens ? { maxTokens: candidateMaxTokens } : {}),
    purpose: `${purpose}:candidate`,
  });
  const candidate = formatResult("candidate", candidateConfig.endpoint, candidateRaw);

  logInfo("llm_compare", "summary_compare_completed", {
    purpose,
    baselineProvider: baseline.provider,
    baselineModel: baseline.model,
    baselineOk: baseline.ok,
    candidateProvider: candidate.provider,
    candidateModel: candidate.model,
    candidateOk: candidate.ok,
  });

  return {
    purpose,
    baseline,
    candidate,
  };
}
