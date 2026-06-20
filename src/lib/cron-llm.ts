import type { CallLLMOptions } from "@/lib/llm";

const CURRENT_CONVERSATION_FALLBACK = {
  firstFallbackProvider: "openai" as const,
  firstFallbackEndpoint:
    process.env.LLM_FIRST_FALLBACK_ENDPOINT?.trim()
    || process.env.CRON_CURRENT_CONVERSATION_LLM_ENDPOINT?.trim()
    || "https://new.sharedchat.cc/codex/v1/responses",
  firstFallbackModel:
    process.env.LLM_FIRST_FALLBACK_MODEL?.trim()
    || process.env.CRON_CURRENT_CONVERSATION_LLM_MODEL?.trim()
    || "gpt-5.4",
  firstFallbackApiKey:
    process.env.LLM_FIRST_FALLBACK_API_KEY?.trim()
    || process.env.CRON_CURRENT_CONVERSATION_LLM_API_KEY?.trim()
    || "",
};

export function withCronConversationFallback<T extends Partial<CallLLMOptions>>(opts: T): T & Partial<CallLLMOptions> {
  return {
    ...CURRENT_CONVERSATION_FALLBACK,
    ...opts,
  };
}
