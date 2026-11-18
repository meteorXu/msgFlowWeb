import { prisma } from "@/lib/db";
import { withCronConversationFallback } from "@/lib/cron-llm";
import { finishReportRun, startReportRun } from "@/lib/report-run";
import { rollingLast24HoursWindow } from "@/lib/report-window";
import { buildResearchMessageBlock, countResearchDigestArtifacts } from "@/lib/research-digest-materials";
import {
  readResearchDigestFromCache,
  researchDigestKeyForDate,
  writeResearchDigestToCache,
} from "@/lib/research-digest-cache";
import {
  mergeIncrementalResearchDigestBySection,
  runSectionedResearchDigestSummary,
} from "@/lib/research-digest-sectioned";
import { buildResearchDigestSections } from "@/lib/research-digest-structure";
import type { CachedResearchDigest } from "@/lib/research-digest-types";
import { listResearchChannels } from "@/lib/research-channels";
import { logInfo, logWarn } from "@/lib/server-log";

export { readResearchDigestFromCache, researchDigestKeyForDate } from "@/lib/research-digest-cache";
export type { CachedResearchDigest } from "@/lib/research-digest-types";

export interface GenerateResearchDigestResult {
  ok: boolean;
  key: string;
  digest: CachedResearchDigest | null;
  regenerated: boolean;
  error?: string;
}

export async function getOrGenerateResearchDigest(
  opts: { force?: boolean; trigger?: string; now?: Date } = {},
): Promise<GenerateResearchDigestResult> {
  const now = opts.now ?? new Date();
  const key = researchDigestKeyForDate(now);
  const existing = await readResearchDigestFromCache(key);
  const shouldCheckIncremental = (opts.trigger ?? "api") === "cron";
  if (existing && !opts.force && !shouldCheckIncremental) {
    logInfo("research_digest", "cache_hit", { key, model: existing.model });
    return { ok: true, key, digest: existing, regenerated: false };
  }

  const window = rollingLast24HoursWindow(now);
  const runId = await startReportRun({
    reportType: "research_digest",
    reportKey: key,
    trigger: opts.trigger ?? "api",
    windowStart: window.start,
    windowEnd: window.end,
  });

  const channels = await listResearchChannels();
  const channelIds = channels.map((c) => c.id);
  if (channelIds.length === 0) {
    await finishReportRun(runId, {
      status: "skipped",
      errorMessage: "no_research_channels",
    });
    logWarn("research_digest", "no_research_channels", { key });
    return { ok: false, key, digest: existing, regenerated: false, error: "no_research_channels" };
  }

  const incrementalCursorIso = existing && !opts.force
    ? (existing.lastMessageAt ?? existing.window?.endIso ?? null)
    : null;
  const incrementalCursor = incrementalCursorIso ? new Date(incrementalCursorIso) : null;
  const lowerBound =
    incrementalCursor && !Number.isNaN(incrementalCursor.getTime()) && incrementalCursor > window.start
      ? { gt: incrementalCursor }
      : { gte: window.start };
  const baseWhere = {
    channelId: { in: channelIds },
    createdAt: { gte: window.start, lte: window.end },
  };
  const rowsWhere = {
    channelId: { in: channelIds },
    createdAt: { ...lowerBound, lte: window.end },
  };

  const totalMessageCount = await prisma.message.count({ where: baseWhere });
  const latestMessage = await prisma.message.findFirst({
    where: baseWhere,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true, createdAt: true },
  });

  const rows = await prisma.message.findMany({
    where: {
      ...rowsWhere,
    },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      content: true,
      createdAt: true,
      channel: { select: { name: true } },
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
      links: {
        select: {
          id: true,
          url: true,
          urlType: true,
          fetchStatus: true,
          extractedText: true,
          artifacts: {
            where: { kind: "audio_summary" },
            select: {
              kind: true,
              status: true,
              content: true,
              errorMessage: true,
            },
            orderBy: { updatedAt: "desc" },
            take: 1,
          },
        },
      },
    },
  });

  const blocks = rows
    .map(buildResearchMessageBlock)
    .filter((block) => block.trim().length > 0);

  const { linkCount, audioLinkCount, audioSummaryCount } = countResearchDigestArtifacts(rows);

  logInfo("research_digest", "input_prepared", {
    key,
    channelCount: channels.length,
    messageCount: rows.length,
    blocks: blocks.length,
    linkCount,
    audioLinkCount,
    audioSummaryCount,
    windowStart: window.start.toISOString(),
    windowEnd: window.end.toISOString(),
    force: opts.force === true,
    incremental: Boolean(existing && !opts.force),
    incrementalCursor: incrementalCursor?.toISOString() ?? null,
    totalMessageCount,
  });

  if (blocks.length === 0) {
    if (existing && !opts.force) {
      await finishReportRun(runId, {
        status: "skipped",
        sourceCount: channels.length,
        messageCount: 0,
        errorMessage: "no_new_messages",
        meta: {
          incremental: true,
          incrementalCursor: incrementalCursor?.toISOString() ?? null,
          totalMessageCount,
          latestMessageAt: latestMessage?.createdAt.toISOString() ?? null,
        },
      });
      logInfo("research_digest", "no_new_messages", {
        key,
        channelCount: channels.length,
        incrementalCursor: incrementalCursor?.toISOString() ?? null,
        latestMessageAt: latestMessage?.createdAt.toISOString() ?? null,
      });
      return { ok: true, key, digest: existing, regenerated: false };
    }
    await finishReportRun(runId, {
      status: "skipped",
      sourceCount: channels.length,
      messageCount: 0,
      errorMessage: "no_recent_messages",
    });
    logWarn("research_digest", "no_recent_messages", { key, channelCount: channels.length });
    return { ok: false, key, digest: existing, regenerated: false, error: "no_recent_messages" };
  }

  const incremental = Boolean(existing && !opts.force);
  const llmRes = await runSectionedResearchDigestSummary({
    llmOverrides: withCronConversationFallback({}),
    purpose: incremental ? "research_digest_incremental" : "research_digest",
    window,
    blocks,
    chunkMaxChars: 18_000,
    // 分块摘要的输出预算 —— **定死 16000**。
    //
    // 之前是 2600：主模型 M3.1 强制自适应思考，思考和正文共用 max_tokens，
    // 预算被思考吃光，正文就是空的 →「empty LLM content」
    // → 整个研报摘要连续 24 次失败（2026-11-12 之后一份都没生成出来）。
    // 提到 8000 之后能跑通了，但实测分块的输出 token 贴着上限走
    // （8000/6624/7034/5242），也就是正文被截断 —— 研报内容本来就多，
    // 截掉的是实打实的信息。所以直接定死 16000，别再抠。
    maxChunkTokens: 16000,
    chunkConcurrency: 4,
    // 超时跟着预算走：M3.1 带思考的一次分块要跑 50~140 秒，
    // 原来卡在 100 秒 —— 慢一点的分块直接被 Abort，
    // 重试一次还是超时，整份摘要就废了（实测 16 个分块里有 3 个超时）。
    timeoutMs: 300_000,
  });

  if (!llmRes.ok || !llmRes.content.trim()) {
    const error = llmRes.error || "empty_digest_content";
    await finishReportRun(runId, {
      status: "error",
      sourceCount: channels.length,
      messageCount: rows.length,
      chunkCount: llmRes.chunkCount,
      inputTokens: llmRes.inputTokens,
      outputTokens: llmRes.outputTokens,
      cost: llmRes.cost,
      errorMessage: error,
      meta: { linkCount, audioLinkCount, audioSummaryCount, sectionMergeCount: llmRes.sectionMergeCount },
    });
    logWarn("research_digest", "generation_failed", {
      key,
      error,
      model: llmRes.model,
      provider: llmRes.provider,
      chunkCount: llmRes.chunkCount,
      sectionMergeCount: llmRes.sectionMergeCount,
    });
    return {
      ok: false,
      key,
      digest: existing,
      regenerated: false,
      error,
    };
  }

  let content = llmRes.content.trim();
  let model = llmRes.model;
  let inputTokens = llmRes.inputTokens;
  let outputTokens = llmRes.outputTokens;
  let cost = llmRes.cost;
  let latencyMs = llmRes.latencyMs;
  let chunkCount = llmRes.chunkCount;
  let sectionMergeCount = llmRes.sectionMergeCount;

  if (incremental && existing) {
    const mergeRes = await mergeIncrementalResearchDigestBySection({
      llmOverrides: withCronConversationFallback({}),
      // 同上：带思考的增量合并也要跑很久，别卡在 100 秒
      timeoutMs: 240_000,
      purpose: "research_digest:incremental_merge",
      window,
      existingContent: existing.content,
      newContent: llmRes.content.trim(),
      baseUsage: llmRes,
    });
    if (!mergeRes.ok || !mergeRes.content.trim()) {
      const error = mergeRes.ok ? "empty_incremental_merge_content" : mergeRes.error;
      await finishReportRun(runId, {
        status: "error",
        sourceCount: channels.length,
        messageCount: rows.length,
        chunkCount,
        inputTokens: mergeRes.inputTokens,
        outputTokens: mergeRes.outputTokens,
        cost: mergeRes.cost,
        errorMessage: error,
        meta: {
          incremental: true,
          linkCount,
          audioLinkCount,
          audioSummaryCount,
          totalMessageCount,
          sectionMergeCount: mergeRes.sectionMergeCount,
        },
      });
      logWarn("research_digest", "incremental_merge_failed", {
        key,
        error,
        model: mergeRes.model,
        provider: mergeRes.provider,
      });
      return { ok: false, key, digest: existing, regenerated: false, error };
    }
    content = mergeRes.content.trim();
    model = mergeRes.model;
    inputTokens = mergeRes.inputTokens;
    outputTokens = mergeRes.outputTokens;
    cost = mergeRes.cost;
    latencyMs = mergeRes.latencyMs;
    chunkCount = mergeRes.chunkCount;
    sectionMergeCount += mergeRes.sectionMergeCount;
  }

  const digest: CachedResearchDigest = {
    content,
    sections: buildResearchDigestSections(content),
    generatedAt: new Date().toISOString(),
    model,
    window: {
      startIso: window.start.toISOString(),
      endIso: window.end.toISOString(),
      startLabel: window.startLabel,
      endLabel: window.endLabel,
    },
    sourceCount: channels.length,
    messageCount: totalMessageCount,
    chunkCount,
    inputTokens,
    outputTokens,
    cost,
    latencyMs,
    lastMessageAt: latestMessage?.createdAt.toISOString() ?? existing?.lastMessageAt ?? null,
    lastMessageId: latestMessage?.id ?? existing?.lastMessageId ?? null,
    incrementMessageCount: incremental ? rows.length : totalMessageCount,
    incremental,
  };

  await writeResearchDigestToCache(key, digest);
  await finishReportRun(runId, {
    status: "success",
    sourceCount: channels.length,
    messageCount: rows.length,
    chunkCount: digest.chunkCount,
    inputTokens: digest.inputTokens,
    outputTokens: digest.outputTokens,
    cost: digest.cost,
    meta: {
      linkCount,
      audioLinkCount,
      audioSummaryCount,
      incremental,
      totalMessageCount,
      lastMessageAt: digest.lastMessageAt,
      lastMessageId: digest.lastMessageId,
      sectionMergeCount,
    },
  });
  logInfo("research_digest", "generated", {
    key,
    model: digest.model,
    messageCount: digest.messageCount,
    sourceCount: digest.sourceCount,
    chunkCount: digest.chunkCount,
    inputTokens: digest.inputTokens,
    outputTokens: digest.outputTokens,
    latencyMs: digest.latencyMs,
    sectionMergeCount,
  });
  return { ok: true, key, digest, regenerated: true };
}
