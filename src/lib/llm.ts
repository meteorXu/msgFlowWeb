/**
 * llm.ts - 海鲸的 LLM 调用层。
 *
 * 目标:被 B(早盘一页纸)和 D(AI 解读, 积分扣费)共用,集中处理:
 *   - 鉴权(env 同 ocr_engine.py 兼容)
 *   - 超时 + 1 次重试
 *   - cost 估算
 *   - 写入 LLMUsage(最佳努力,失败不阻塞主流程)
 *
 * 当前仅实现 MiniMax(plan §7.6);D 上线时新增 Claude provider 即可。
 */

import { prisma } from "@/lib/db";

// env 名字跟 sync-worker/ocr_engine.py 对齐,共用同一份 key
const MINIMAX_KEY_ENV_NAMES = [
  "ANTHROPIC_AUTH_TOKEN",
  "MiniMax_API_KEY",
  "MINIMAX_API_KEY",
  "MiniMax_API_KEY",
  "MINIMAX_API_KEY",
] as const;

const DEFAULT_MINIMAX_ENDPOINT = "https://api.minimaxi.com/v1/text/chatcompletion_v2";
const DEFAULT_MINIMAX_MODEL = "MiniMax-Text-01";
const DEFAULT_TIMEOUT_MS = 30_000;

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
  /** LLMUsage.channelId,跟该次调用的语义来源挂钩 */
  channelId?: string | null;
  /** 写到 LLMUsage 的备注(目前 schema 没有,留接口) */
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
}

export interface LLMError {
  ok: false;
  error: string;
  model: string;
  latencyMs: number;
}

export type LLMResult = LLMSuccess | LLMError;

function getApiKey(): string {
  for (const name of MINIMAX_KEY_ENV_NAMES) {
    const v = process.env[name]?.trim();
    if (v) return v;
  }
  throw new Error(
    `LLM API key not set. Set one of: ${MINIMAX_KEY_ENV_NAMES.join(", ")}`,
  );
}

// MiniMax Text-01 公开报价:input 1¥/M token,output 8¥/M token(粗估)。
// 如需调整,改这里或后续接 env override。
const COST_INPUT_PER_1K = 0.001;
const COST_OUTPUT_PER_1K = 0.008;

function estimateCost(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1000) * COST_INPUT_PER_1K + (outputTokens / 1000) * COST_OUTPUT_PER_1K;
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
  } catch (e) {
    console.error("[llm] LLMUsage write failed:", e);
  }
}

export async function callLLM(opts: CallLLMOptions): Promise<LLMResult> {
  const model = opts.model ?? process.env.LLM_MODEL ?? DEFAULT_MINIMAX_MODEL;
  const endpoint = opts.endpoint ?? process.env.LLM_ENDPOINT ?? DEFAULT_MINIMAX_ENDPOINT;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxTokens = opts.maxTokens ?? 2048;
  const temperature = opts.temperature ?? 0.3;
  const start = Date.now();

  let apiKey: string;
  try {
    apiKey = getApiKey();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg, model, latencyMs: 0 };
  }

  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model,
          messages: opts.messages,
          max_tokens: maxTokens,
          temperature,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(t);

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        lastErr = `HTTP ${res.status}: ${body.slice(0, 200)}`;
        if (res.status >= 500 && attempt === 0) continue;
        return { ok: false, error: lastErr, model, latencyMs: Date.now() - start };
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content ?? "";
      const usage = data?.usage ?? {};
      const inputTokens = Number(usage.prompt_tokens ?? 0);
      const outputTokens = Number(usage.completion_tokens ?? 0);
      const cost = estimateCost(inputTokens, outputTokens);

      await recordUsage(model, inputTokens, outputTokens, cost, opts.channelId);

      return {
        ok: true,
        content: typeof content === "string" ? content : JSON.stringify(content),
        inputTokens,
        outputTokens,
        cost,
        model,
        latencyMs: Date.now() - start,
      };
    } catch (e) {
      clearTimeout(t);
      lastErr = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      if (e instanceof Error && e.name === "AbortError") lastErr = "timeout";
      // network/timeout → retry
    }
  }
  return { ok: false, error: lastErr || "unknown", model, latencyMs: Date.now() - start };
}
