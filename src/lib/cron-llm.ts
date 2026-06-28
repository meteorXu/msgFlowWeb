import type { CallLLMOptions } from "@/lib/llm";

export function withCronConversationFallback<T extends Partial<CallLLMOptions>>(opts: T): T & Partial<CallLLMOptions> {
  return opts;
}
