import type { LLMMessage } from "@/lib/llm-types";

/**
 * MiniMax 的 M3.1 系列强制要求 adaptive thinking。
 *
 * 带 thinking:{type:"disabled"} 会被直接 400 拒绝：
 *   invalid params, model "MiniMax-M3.1-Flash" requires adaptive thinking;
 *   thinking.type="disabled" is not supported
 *
 * 这些模型改用官方文本生成接口的 output_config.effort 参数。
 * effort 取 "high"：取 "max" 会多出思考块和思考 token（实测多 20 个 token，
 * 收益不抵成本）。响应里出现的 thinking 块解析时会被忽略
 * —— parseAnthropicResponse 只取 type === "text" 的块。
 */
export function requiresAdaptiveThinking(model: string): boolean {
  return /M3\.1/i.test(model);
}

export function buildAnthropicBody(
  model: string,
  messages: LLMMessage[],
  maxTokens: number,
  temperature: number,
) {
  const system = messages.find((m) => m.role === "system")?.content ?? "";
  const chatMessages = messages
    .filter((m) => m.role !== "system")
    .map((m) => ({ role: m.role, content: m.content }));

  return {
    model,
    max_tokens: maxTokens,
    temperature,
    ...(requiresAdaptiveThinking(model)
      ? { output_config: { effort: "high" } }
      : { thinking: { type: "disabled" } }),
    ...(system ? { system } : {}),
    messages: chatMessages,
  };
}

export function buildMinimaxBody(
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

export function isResponsesEndpoint(endpoint: string): boolean {
  return endpoint.toLowerCase().endsWith("/responses");
}

export function buildOpenAIResponsesBody(
  model: string,
  messages: LLMMessage[],
  maxTokens: number | null,
  temperature: number,
) {
  return {
    model,
    input: messages.map((message) => ({
      role: message.role,
      content: message.content,
    })),
    ...(typeof maxTokens === "number" ? { max_output_tokens: maxTokens } : {}),
    temperature,
  };
}

export function parseAnthropicResponse(data: Record<string, unknown>): {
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

export function parseMinimaxResponse(data: Record<string, unknown>): {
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

export function parseOpenAIResponse(data: Record<string, unknown>): {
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

export function minimaxBusinessError(data: Record<string, unknown>): string | null {
  const baseResp = data.base_resp as Record<string, unknown> | undefined;
  if (!baseResp) return null;
  const statusCode = Number(baseResp.status_code ?? 0);
  if (!statusCode) return null;
  const statusMsg = typeof baseResp.status_msg === "string" ? baseResp.status_msg : "unknown";
  return `MiniMax business status ${statusCode}: ${statusMsg}`;
}

/**
 * 响应里只有思考、没有正文 —— 也就是「预算被思考吃光了」。
 *
 * M3.1 这类强制自适应思考的模型，思考和正文共用 max_tokens。
 * 预算给小了，模型把额度全花在 thinking 上，正文就是空的，
 * 解析出来 content 为空 → 报 "empty LLM content"。
 * （智库研报摘要 2026-11-12 之后连续 24 次死在这儿。）
 *
 * 三种响应形状都认：
 *   - Anthropic 兼容：content 里有 type=thinking / redacted_thinking 的块
 *   - OpenAI chat 兼容：message.reasoning_content / message.reasoning
 *   - Responses：output 里有 type=reasoning 的项
 */
export function responseHasThinkingOnly(
  data: Record<string, unknown>,
  provider: string,
): boolean {
  if (provider === "anthropic") {
    const blocks = Array.isArray(data.content) ? data.content : [];
    const hasThinking = blocks.some((block) => {
      const type = (block as Record<string, unknown> | undefined)?.type;
      return type === "thinking" || type === "redacted_thinking";
    });
    const hasText = blocks.some((block) => {
      const entry = block as Record<string, unknown> | undefined;
      return entry?.type === "text" && typeof entry.text === "string" && entry.text.trim().length > 0;
    });
    return hasThinking && !hasText;
  }

  const choices = Array.isArray(data.choices) ? data.choices : [];
  const hasReasoning = choices.some((choice) => {
    const message = (choice as Record<string, unknown> | undefined)?.message as
      | Record<string, unknown>
      | undefined;
    if (!message) return false;
    const reasoning = message.reasoning_content ?? message.reasoning;
    return typeof reasoning === "string" && reasoning.trim().length > 0;
  });
  const hasChatText = choices.some((choice) => {
    const message = (choice as Record<string, unknown> | undefined)?.message as
      | Record<string, unknown>
      | undefined;
    return typeof message?.content === "string" && message.content.trim().length > 0;
  });
  if (hasReasoning) return !hasChatText;

  const output = Array.isArray(data.output) ? data.output : [];
  const hasReasoningItem = output.some(
    (item) => (item as Record<string, unknown> | undefined)?.type === "reasoning",
  );
  const hasOutputText = output.some((item) => {
    const entry = item as Record<string, unknown> | undefined;
    if (!entry) return false;
    if (typeof entry.text === "string" && entry.text.trim()) return true;
    if (typeof entry.output_text === "string" && entry.output_text.trim()) return true;
    return Array.isArray(entry.content) && entry.content.some(
      (block) => typeof (block as Record<string, unknown> | undefined)?.text === "string"
        && String((block as Record<string, unknown>).text).trim().length > 0,
    );
  });
  return hasReasoningItem && !hasOutputText;
}
