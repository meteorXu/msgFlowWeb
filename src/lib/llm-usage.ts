import { prisma } from "@/lib/db";
import type { LLMProvider } from "@/lib/llm-types";

export function estimateCost(provider: LLMProvider, inputTokens: number, outputTokens: number): number {
  if (provider === "minimax") {
    const inputPer1K = 0.001;
    const outputPer1K = 0.008;
    return (inputTokens / 1000) * inputPer1K + (outputTokens / 1000) * outputPer1K;
  }
  return 0;
}

export async function recordUsage(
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
  } catch (error) {
    console.error("[llm] LLMUsage write failed:", error);
  }
}
