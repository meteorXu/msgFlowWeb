import type { LLMMessage } from "@/lib/llm-types";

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
    thinking: { type: "disabled" },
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
