import { callLLM, type CallLLMOptions, type LLMMessage } from "@/lib/llm";
import { logInfo, logWarn } from "@/lib/server-log";

export interface SummaryChunk {
  index: number;
  text: string;
}

export interface MapReduceSummaryResult {
  ok: boolean;
  content: string;
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  chunkCount: number;
  error?: string;
}

export interface ChunkedSummaryResult extends MapReduceSummaryResult {
  partials: string[];
}

export function chunkTextBlocks(blocks: string[], maxChars: number): SummaryChunk[] {
  const chunks: SummaryChunk[] = [];
  let current: string[] = [];
  let currentLen = 0;

  const flush = () => {
    if (current.length === 0) return;
    chunks.push({ index: chunks.length + 1, text: current.join("\n\n") });
    current = [];
    currentLen = 0;
  };

  for (const block of blocks) {
    const text = block.trim();
    if (!text) continue;
    if (text.length > maxChars) {
      flush();
      for (let offset = 0; offset < text.length; offset += maxChars) {
        chunks.push({
          index: chunks.length + 1,
          text: text.slice(offset, offset + maxChars),
        });
      }
      continue;
    }
    if (currentLen + text.length + 2 > maxChars) flush();
    current.push(text);
    currentLen += text.length + 2;
  }

  flush();
  return chunks;
}

export async function runChunkedSummary(input: {
  purpose: string;
  systemPrompt: string;
  chunkPrompt: string;
  blocks: string[];
  llmOverrides?: Partial<CallLLMOptions>;
  chunkMaxChars?: number;
  maxChunkTokens?: number;
  chunkConcurrency?: number;
  temperature?: number;
  timeoutMs?: number;
}): Promise<ChunkedSummaryResult> {
  const chunks = chunkTextBlocks(input.blocks, input.chunkMaxChars ?? 14_000);
  if (chunks.length === 0) {
    return {
      ok: false,
      content: "",
      model: "",
      provider: "",
      inputTokens: 0,
      outputTokens: 0,
      cost: 0,
      latencyMs: 0,
      chunkCount: 0,
      partials: [],
      error: "no_input_blocks",
    };
  }

  logInfo("map_reduce_summary", "chunks_prepared", {
    purpose: input.purpose,
    chunkCount: chunks.length,
    chunkMaxChars: input.chunkMaxChars ?? 14_000,
  });

  const partials: string[] = new Array(chunks.length);
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCost = 0;
  let totalLatencyMs = 0;
  let lastModel = "";
  let lastProvider = "";
  let failed: ChunkedSummaryResult | null = null;
  let nextIndex = 0;
  const workerCount = Math.min(
    Math.max(1, input.chunkConcurrency ?? 3),
    chunks.length,
  );

  async function summarizeChunk(chunk: SummaryChunk) {
    const messages: LLMMessage[] = [
      { role: "system", content: input.systemPrompt },
      {
        role: "user",
        content: `${input.chunkPrompt}\n\n# 分块 ${chunk.index}/${chunks.length}\n${chunk.text}`,
      },
    ];
    const result = await callLLM({
      ...(input.llmOverrides ?? {}),
      messages,
      temperature: input.temperature ?? 0.25,
      // 默认给足预算 —— M3.1 的思考和正文共用 max_tokens，
      // 给小了正文会被思考挤没（见 llm.ts 的 thinking-only 重试）。
      maxTokens: input.maxChunkTokens ?? 8000,
      timeoutMs: input.timeoutMs ?? 240_000,
      purpose: `${input.purpose}:chunk`,
    });
    if (!result.ok) {
      logWarn("map_reduce_summary", "chunk_failed", {
        purpose: input.purpose,
        chunkIndex: chunk.index,
        error: result.error,
        model: result.model,
        provider: result.provider,
      });
      failed = {
        ok: false,
        content: "",
        model: result.model,
        provider: result.provider,
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        cost: totalCost,
        latencyMs: totalLatencyMs + result.latencyMs,
        chunkCount: chunks.length,
        partials: partials.filter(Boolean),
        error: result.error,
      };
      return;
    }

    partials[chunk.index - 1] = result.content.trim();
    totalInputTokens += result.inputTokens;
    totalOutputTokens += result.outputTokens;
    totalCost += result.cost;
    totalLatencyMs += result.latencyMs;
    lastModel = result.model;
    lastProvider = result.provider;
    logInfo("map_reduce_summary", "chunk_completed", {
      purpose: input.purpose,
      chunkIndex: chunk.index,
      chunkCount: chunks.length,
      model: result.model,
      provider: result.provider,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      latencyMs: result.latencyMs,
    });
  }

  async function worker() {
    while (!failed) {
      const chunk = chunks[nextIndex];
      nextIndex += 1;
      if (!chunk) return;
      await summarizeChunk(chunk);
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  if (failed) return failed;

  return {
    ok: true,
    content: partials.join("\n\n"),
    model: lastModel,
    provider: lastProvider,
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cost: totalCost,
    latencyMs: totalLatencyMs,
    chunkCount: chunks.length,
    partials,
  };
}

export async function runMapReduceSummary(input: {
  purpose: string;
  systemPrompt: string;
  chunkPrompt: string;
  mergePrompt: string;
  blocks: string[];
  llmOverrides?: Partial<CallLLMOptions>;
  chunkMaxChars?: number;
  maxChunkTokens?: number;
  maxMergeTokens?: number;
  chunkConcurrency?: number;
  temperature?: number;
  timeoutMs?: number;
}): Promise<MapReduceSummaryResult> {
  const chunked = await runChunkedSummary(input);
  if (!chunked.ok) return chunked;
  if (chunked.partials.length === 1) return chunked;

  const merge = await callLLM({
    ...(input.llmOverrides ?? {}),
    messages: [
      { role: "system", content: input.systemPrompt },
      {
        role: "user",
        content: `${input.mergePrompt}\n\n${chunked.partials
          .map((partial, index) => `# 分块摘要 ${index + 1}\n${partial}`)
          .join("\n\n")}`,
      },
    ],
    temperature: input.temperature ?? 0.25,
    maxTokens: input.maxMergeTokens ?? 8000,
    timeoutMs: input.timeoutMs ?? 240_000,
    purpose: `${input.purpose}:merge`,
  });

  const totalLatencyMs = chunked.latencyMs + merge.latencyMs;
  if (!merge.ok) {
    return {
      ok: false,
      content: "",
      model: merge.model,
      provider: merge.provider,
      inputTokens: chunked.inputTokens,
      outputTokens: chunked.outputTokens,
      cost: chunked.cost,
      latencyMs: totalLatencyMs,
      chunkCount: chunked.chunkCount,
      error: merge.error,
    };
  }

  return {
    ok: true,
    content: merge.content.trim(),
    model: merge.model,
    provider: merge.provider,
    inputTokens: chunked.inputTokens + merge.inputTokens,
    outputTokens: chunked.outputTokens + merge.outputTokens,
    cost: chunked.cost + merge.cost,
    latencyMs: totalLatencyMs,
    chunkCount: chunked.chunkCount,
  };
}
