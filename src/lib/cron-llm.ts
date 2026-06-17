import type { CallLLMOptions } from "@/lib/llm";

const CURRENT_CONVERSATION_FALLBACK = {
  fallbackProvider: "openai" as const,
  fallbackEndpoint:
    process.env.CRON_CURRENT_CONVERSATION_LLM_ENDPOINT?.trim()
    || process.env.LLM_FALLBACK_ENDPOINT?.trim()
    || "https://new.sharedchat.cc/codex/v1/responses",
  fallbackModel:
    process.env.CRON_CURRENT_CONVERSATION_LLM_MODEL?.trim()
    || process.env.LLM_FALLBACK_MODEL?.trim()
    || "gpt-5.5",
  fallbackApiKey:
    process.env.CRON_CURRENT_CONVERSATION_LLM_API_KEY?.trim()
    || process.env.LLM_FALLBACK_API_KEY?.trim()
    || process.env.OPENAI_API_KEY?.trim()
    || "",
};

export function withCronConversationFallback<T extends Partial<CallLLMOptions>>(opts: T): T & Partial<CallLLMOptions> {
  return {
    ...CURRENT_CONVERSATION_FALLBACK,
    ...opts,
  };
}
