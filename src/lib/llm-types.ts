export type LLMProvider = "anthropic" | "minimax" | "openai";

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
  thirdFallbackModel?: string;
  thirdFallbackEndpoint?: string;
  thirdFallbackApiKey?: string;
  thirdFallbackProvider?: LLMProvider;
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

export interface ResolvedProviderConfig {
  provider: LLMProvider;
  endpoint: string;
  model: string;
  apiKey: string;
  modelPool?: string[];
}
