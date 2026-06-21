export type ResearchDigestSectionTone = "slate" | "amber" | "rose" | "sky" | "emerald";

export interface ResearchDigestSection {
  id: "mainlines" | "catalysts" | "risks" | "channels" | "watchlist";
  title: string;
  eyebrow: string;
  tone: ResearchDigestSectionTone;
  body?: string;
  items: string[];
}

export interface CachedResearchDigest {
  content: string;
  sections?: ResearchDigestSection[];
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
