/**
 * brief.ts - 盘前早知道生成器。
 *
 * 串联 brief-data + brief-prompt + llm:
 *   1. gatherBriefData(): 拉数据
 *   2. buildBriefMessages(): 装 prompt
 *   3. callLLM(): 出 markdown
 *   4. 缓存到 SystemSettings.brief_yyyymmdd
 *
 * 缓存命中逻辑(供 /api/cron/brief 和 /api/dashboard/brief 共用):
 *   - 今日 brief 已存在 → 直接返回
 *   - 否则调 LLM 重新生成
 */

import { prisma } from "@/lib/db";
import { runMapReduceSummary } from "@/lib/map-reduce-summary";
import { withCronConversationFallback } from "@/lib/cron-llm";
import { gatherBriefData } from "./brief-data";
import {
  BRIEF_SYSTEM_PROMPT,
  buildBriefChunkPrompt,
  buildBriefMaterialBlocks,
  buildBriefMergePrompt,
  buildBriefMessages,
} from "./brief-prompt";
import { callLLM } from "./llm";
import { finishReportRun, startReportRun } from "./report-run";
import { logInfo, logWarn } from "./server-log";
import { buildBigVDocxBriefContent, collectBigVDocxDocuments } from "./brief-bigv-docx";
import { generatePremarketChannelSummaries } from "./brief-channel-premarket";
import { buildPremarketValidationChecklist, type PremarketValidationItem } from "./brief-validation";

export { buildPremarketValidationChecklist, type PremarketValidationItem } from "./brief-validation";

export interface CachedBrief {
  content: string;
  generatedAt: string;
  model: string;
  window: { startIso: string; endIso: string; startLabel: string; endLabel: string };
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  chunkCount?: number;
  sourceCount?: number;
  messageCount?: number;
  linkCount?: number;
  promptChars?: number;
  mode?: "llm" | "bigv_docx" | "premarket_only";
  validationChecklist?: PremarketValidationItem[];
}

export function briefKeyForDate(d: Date = new Date()): string {
  // 业务日期 = Asia/Shanghai 的 yyyymmdd
  const bj = new Date(d.getTime() + 8 * 3_600_000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bj.getUTCDate()).padStart(2, "0");
  return `brief_${y}${m}${dd}`;
}

export async function readBriefFromCache(key: string): Promise<CachedBrief | null> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key } });
    if (!row) return null;
    const obj = JSON.parse(row.value);
    if (typeof obj?.content !== "string") return null;
    return obj as CachedBrief;
  } catch {
    return null;
  }
}

export async function writeBriefToCache(key: string, brief: CachedBrief): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(brief) },
    create: {
      key,
      value: JSON.stringify(brief),
      description: `盘前早知道 ${brief.window.endLabel} 生成`,
    },
  });
}

export interface GenerateBriefResult {
  ok: boolean;
  brief: CachedBrief | null;
  error?: string;
  regenerated: boolean;
}

const BRIEF_SINGLE_CALL_MAX_CHARS = 32_000;
const BRIEF_CHUNK_MAX_CHARS = 16_000;

/**
 * 直接从 premarketChannelSummaries 构建内容，只输出"各渠道明日看法"一个 H2。
 */
function buildContentFromPremarketSummaries(data: Awaited<ReturnType<typeof gatherBriefData>>): string {
  const summaries = data.premarketChannelSummaries;
  if (!summaries.length) {
    return "## 各渠道明日看法\n\n（暂无有效盘前思路）";
  }

  const lines: string[] = ["## 各渠道明日看法", ""];
  for (const item of summaries) {
    lines.push(`### ${item.channelName}`, "");
    lines.push(item.summary.trim(), "");
    lines.push("");
  }
  return lines.join("\n");
}

async function generateBriefContent(
  data: Awaited<ReturnType<typeof gatherBriefData>>,
): Promise<{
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
}> {
  const messages = buildBriefMessages(data);
  const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
  if (promptChars <= BRIEF_SINGLE_CALL_MAX_CHARS) {
    const llmRes = await callLLM({
      ...withCronConversationFallback({}),
      messages,
      temperature: 0.3,
      maxTokens: 4096,
      timeoutMs: 240_000,
      purpose: "brief_today",
    });
    return {
      ok: llmRes.ok,
      content: llmRes.ok ? llmRes.content : "",
      model: llmRes.model,
      provider: llmRes.provider,
      inputTokens: llmRes.ok ? llmRes.inputTokens : 0,
      outputTokens: llmRes.ok ? llmRes.outputTokens : 0,
      cost: llmRes.ok ? llmRes.cost : 0,
      latencyMs: llmRes.latencyMs,
      chunkCount: 1,
      error: llmRes.ok ? undefined : llmRes.error,
    };
  }

  return runMapReduceSummary({
    llmOverrides: withCronConversationFallback({}),
    purpose: "brief_today",
    systemPrompt: BRIEF_SYSTEM_PROMPT,
    chunkPrompt: buildBriefChunkPrompt(data),
    mergePrompt: buildBriefMergePrompt(data),
    blocks: buildBriefMaterialBlocks(data),
    chunkMaxChars: BRIEF_CHUNK_MAX_CHARS,
    // 给足预算：M3.1 的思考和正文共用 max_tokens，给小了正文会被挤没。
    maxChunkTokens: 8000,
    maxMergeTokens: 8000,
    chunkConcurrency: 3,
    temperature: 0.3,
    // 带思考的 M3.1 一次分块要 50~110 秒，90 秒会打到一半被掐断
    timeoutMs: 240_000,
  });
}

export async function generateTodayBrief(
  opts: { now?: Date; endAt?: Date } = {},
): Promise<GenerateBriefResult> {
  const now = opts.now ?? new Date();
  const data = await gatherBriefData(now, { endAt: opts.endAt });
  const linkCount = [...data.bigVMessages, ...data.messages].reduce((sum, message) => sum + message.links.length, 0);

  const bigVDocxDocuments = collectBigVDocxDocuments(data);
  let promptChars = 0;
  if (bigVDocxDocuments.length > 0) {
    const messages = buildBriefMessages(data);
    promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
    logInfo("brief", "input_prepared", {
      channelCount: data.source.channelCount,
      messageCount: data.source.messageCount,
      linkCount,
      promptChars,
      windowStart: data.window.startIso,
      windowEnd: data.window.endIso,
    });
    const content = buildBigVDocxBriefContent(bigVDocxDocuments);
    const result = {
      ok: true,
      brief: {
        content,
        generatedAt: new Date().toISOString(),
        model: "bigv-docx-direct",
        window: data.window,
        inputTokens: 0,
        outputTokens: 0,
        cost: 0,
        latencyMs: 0,
        chunkCount: 0,
        sourceCount: data.source.channelCount,
        messageCount: data.source.messageCount,
        linkCount,
        promptChars,
        mode: "bigv_docx" as const,
        validationChecklist: buildPremarketValidationChecklist(content),
      },
      regenerated: true,
    };
    logInfo("brief", "bigv_docx_direct", {
      docxCount: bigVDocxDocuments.length,
      messageCount: data.source.messageCount,
      windowStart: data.window.startIso,
      windowEnd: data.window.endIso,
    });
    return result;
  }

  const premarketSummaries = await generatePremarketChannelSummaries(data);
  if (!premarketSummaries.summaries.length) {
    const fallback = await generateBriefContent(data);
    if (!fallback.ok || !fallback.content.trim()) {
      return {
        ok: false,
        brief: null,
        error: fallback.error ?? "brief_content_empty",
        regenerated: false,
      };
    }

    const fallbackContent = fallback.content.trim();
    const result = {
      ok: true,
      brief: {
        content: fallbackContent,
        generatedAt: new Date().toISOString(),
        model: fallback.model,
        window: data.window,
        inputTokens: fallback.inputTokens,
        outputTokens: fallback.outputTokens,
        cost: fallback.cost,
        latencyMs: fallback.latencyMs,
        chunkCount: fallback.chunkCount,
        sourceCount: data.source.channelCount,
        messageCount: data.source.messageCount,
        linkCount,
        promptChars,
        mode: "llm" as const,
        validationChecklist: buildPremarketValidationChecklist(fallbackContent),
      },
      regenerated: true,
    };
    logInfo("brief", "premarket_empty_fallback", {
      model: result.brief.model,
      sourceCount: result.brief.sourceCount,
      messageCount: result.brief.messageCount,
      linkCount,
      windowStart: data.window.startIso,
      windowEnd: data.window.endIso,
    });
    return result;
  }

  data.premarketChannelSummaries = premarketSummaries.summaries;
  logInfo("brief", "input_prepared", {
    channelCount: data.source.channelCount,
    messageCount: data.source.messageCount,
    linkCount,
    bigVPremarketSummaryCount: premarketSummaries.summaries.length,
    windowStart: data.window.startIso,
    windowEnd: data.window.endIso,
  });

  // 直接用 premarketChannelSummaries 构建内容，跳过最终 LLM 调用
  const content = buildContentFromPremarketSummaries(data);

  // 如果构建的内容是"暂无有效盘前思路"，说明没有有效摘要，走 fallback
  if (content.includes("（暂无有效盘前思路）")) {
    logInfo("brief", "premarket_empty_fallback_trigger", {
      channelCount: data.source.channelCount,
      messageCount: data.source.messageCount,
      windowStart: data.window.startIso,
      windowEnd: data.window.endIso,
    });
    const fallback = await generateBriefContent(data);
    if (!fallback.ok || !fallback.content.trim()) {
      return {
        ok: false,
        brief: null,
        error: fallback.error ?? "brief_content_empty",
        regenerated: false,
      };
    }

    const fallbackContent = fallback.content.trim();
    const result = {
      ok: true,
      brief: {
        content: fallbackContent,
        generatedAt: new Date().toISOString(),
        model: fallback.model,
        window: data.window,
        inputTokens: fallback.inputTokens,
        outputTokens: fallback.outputTokens,
        cost: fallback.cost,
        latencyMs: fallback.latencyMs,
        chunkCount: fallback.chunkCount,
        sourceCount: data.source.channelCount,
        messageCount: data.source.messageCount,
        linkCount,
        promptChars,
        mode: "llm" as const,
        validationChecklist: buildPremarketValidationChecklist(fallbackContent),
      },
      regenerated: true,
    };
    logInfo("brief", "premarket_empty_fallback_success", {
      model: result.brief.model,
      sourceCount: result.brief.sourceCount,
      messageCount: result.brief.messageCount,
      linkCount,
      windowStart: data.window.startIso,
      windowEnd: data.window.endIso,
    });
    return result;
  }

  const result = {
    ok: true,
    brief: {
      content,
      generatedAt: new Date().toISOString(),
      model: premarketSummaries.model || "premarket-channel-summary",
      window: data.window,
      inputTokens: premarketSummaries.inputTokens,
      outputTokens: premarketSummaries.outputTokens,
      cost: premarketSummaries.cost,
      latencyMs: premarketSummaries.latencyMs,
      chunkCount: premarketSummaries.chunkCount,
      sourceCount: data.source.channelCount,
      messageCount: data.source.messageCount,
      linkCount,
      promptChars: 0,
      mode: "premarket_only" as const,
    },
    regenerated: true,
  };
  logInfo("brief", "generated", {
    model: result.brief.model,
    inputTokens: result.brief.inputTokens,
    outputTokens: result.brief.outputTokens,
    latencyMs: result.brief.latencyMs,
    chunkCount: result.brief.chunkCount,
    bigVPremarketSummaryCount: premarketSummaries.summaries.length,
  });
  return result;
}

/**
 * 读取今日 brief,不存在或过期则生成。
 * - force=true 时强制重生成(调试用)
 */
export async function getOrGenerateTodayBrief(
  opts: { force?: boolean; trigger?: string; now?: Date; endAt?: Date } = {},
): Promise<GenerateBriefResult> {
  const key = briefKeyForDate(opts.now);
  const existing = await readBriefFromCache(key);
  if (existing && !opts.force) {
    logInfo("brief", "cache_hit", { key, model: existing.model });
    return { ok: true, brief: existing, regenerated: false };
  }

  const runId = await startReportRun({
    reportType: "brief_today",
    reportKey: key,
    trigger: opts.trigger ?? "api",
  });
  const generated = await generateTodayBrief({ now: opts.now, endAt: opts.endAt });
  if (!generated.ok || !generated.brief) {
    logWarn("brief", "generate_failed_with_cache_fallback", {
      key,
      hasExisting: Boolean(existing),
      error: generated.error,
    });
    await finishReportRun(runId, {
      status: "error",
      errorMessage: generated.error ?? "generate_failed",
    });
    return {
      ok: false,
      brief: existing, // 失败时返回旧版本(如果有)
      error: generated.error,
      regenerated: false,
    };
  }

  await writeBriefToCache(key, generated.brief);
  await finishReportRun(runId, {
    status: "success",
    sourceCount: generated.brief.sourceCount ?? 0,
    messageCount: generated.brief.messageCount ?? 0,
    chunkCount: generated.brief.chunkCount ?? 1,
    inputTokens: generated.brief.inputTokens,
    outputTokens: generated.brief.outputTokens,
    cost: generated.brief.cost,
    meta: {
      linkCount: generated.brief.linkCount ?? 0,
      promptChars: generated.brief.promptChars ?? 0,
    },
  });
  logInfo("brief", "cache_written", { key, model: generated.brief.model });
  return { ok: true, brief: generated.brief, regenerated: true };
}
