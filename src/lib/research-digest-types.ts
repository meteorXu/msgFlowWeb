export interface CachedResearchDigest {
  content: string;
  generatedAt: string;
  model: string;
  window: {
    startIso: string;
    endIso: string;
    startLabel: string;
    endLabel: string;
  };
  sourceCount: number;
  messageCount: number;
  chunkCount: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  lastMessageAt?: string | null;
  lastMessageId?: string | null;
  incrementMessageCount?: number;
  incremental?: boolean;
}
