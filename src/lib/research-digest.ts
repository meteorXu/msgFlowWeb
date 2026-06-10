import { prisma } from "@/lib/db";
import { runMapReduceSummary } from "@/lib/map-reduce-summary";
import { isAudioUrl } from "@/lib/message-artifacts";
import { finishReportRun, startReportRun } from "@/lib/report-run";
import { reportDateKey, rollingLast24HoursWindow } from "@/lib/report-window";
import { listResearchChannels } from "@/lib/research-channels";
import { logInfo, logWarn } from "@/lib/server-log";
import { appendUniqueOcrText } from "@/lib/text-normalize";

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
}

const SOURCE_TEXT_LIMIT = 3_000;
const LINK_TEXT_LIMIT = 1_600;
const OCR_TEXT_LIMIT = 1_200;
const AUDIO_SUMMARY_LIMIT = 1_800;

export function researchDigestKeyForDate(d: Date = new Date()): string {
  return reportDateKey("research_digest", d);
}

export async function readResearchDigestFromCache(
  key: string,
): Promise<CachedResearchDigest | null> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key } });
    if (!row) return null;
    const obj = JSON.parse(row.value);
    if (typeof obj?.content !== "string" || obj.content.trim().length === 0) return null;
    return obj as CachedResearchDigest;
  } catch {
    return null;
  }
}

async function writeResearchDigestToCache(
  key: string,
  digest: CachedResearchDigest,
): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(digest) },
    create: {
      key,
      value: JSON.stringify(digest),
      description: `智库聚合 ${digest.window.endLabel} 生成`,
    },
  });
}

function clip(value: string | null | undefined, limit: number): string {
  const text = (value ?? "").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function formatChina(d: Date): string {
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function researchSystemPrompt(): string {
  return [
    "你是顶级买方研究主管，负责把多个智库/机构信息源压缩成可交易、可复盘的中文研究简报。",
    "只基于给定材料，不要编造价格、涨跌幅、评级、确定性结论或未出现的标的。",
    "如果材料里有原始链接、音频链接、OCR 或链接抓取文本，要把这些派生信息纳入判断；音频未完成转写时只说明存在待处理音频，不要猜内容。",
  ].join("\n");
}

function researchChunkPrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "请先对当前分块做中间摘要，输出：",
    "1. 主线和证据链；2. 重点机会/催化；3. 分歧/风险；4. 涉及频道和原始链接线索；5. 需要在最终合并时保留的高价值信息。",
    "要求短句、高密度，避免空话，不要逐字长篇复制原文。",
  ].join("\n");
}

function researchMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把所有分块摘要合并为一份智库聚合简报，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "固定结构：",
    "## 今日主线",
    "3-5 条，每条包含逻辑链和信源依据。",
    "## 重点机会与催化",
    "按板块/主题归纳。",
    "## 分歧与风险",
    "列出材料之间的分歧、未验证假设和需要盘中观察的点。",
    "## 分频道摘要",
    "按频道压缩各自最重要信息。",
    "## 跟踪清单",
    "列出后续要跟踪的标的、事件、链接或音频材料。",
  ].join("\n");
}

function buildMessageBlock(row: {
  id: string;
  content: string;
  createdAt: Date;
  channel: { name: string };
  imagesList: { ocrText: string | null }[];
  links: {
    id: string;
    url: string;
    urlType: string;
    fetchStatus: string;
    extractedText: string | null;
    artifacts: {
      kind: string;
      status: string;
      content: string | null;
      errorMessage: string | null;
    }[];
  }[];
}): string {
  const ocrText = row.imagesList
    .map((image) => clip(image.ocrText, OCR_TEXT_LIMIT))
    .filter(Boolean)
    .join("\n");
  const mergedContent = appendUniqueOcrText(row.content, [ocrText]);
  const parts = [
    `# [${row.channel.name}] ${formatChina(row.createdAt)} messageId=${row.id}`,
    `正文：${clip(mergedContent, SOURCE_TEXT_LIMIT)}`,
  ];

  if (row.links.length > 0) {
    const linkLines = row.links.map((link, index) => {
      const artifact = link.artifacts.find((item) => item.kind === "audio_summary");
      const lines = [
        `链接${index + 1}：[${link.urlType}/${link.fetchStatus}] ${link.url}`,
      ];
      const extracted = clip(link.extractedText, LINK_TEXT_LIMIT);
      if (extracted) lines.push(`链接提取文本：${extracted}`);
      if (artifact?.status === "success" && artifact.content) {
        lines.push(`音频摘要：${clip(artifact.content, AUDIO_SUMMARY_LIMIT)}`);
      } else if (isAudioUrl(link.url)) {
        lines.push(`音频状态：${artifact?.status ?? "not_processed"}，原始音频链接待转写/摘要。`);
      }
      return lines.join("\n");
    });
    parts.push(`原始链接与派生内容：\n${linkLines.join("\n")}`);
  }

  return parts.filter(Boolean).join("\n");
}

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
  if (existing && !opts.force) {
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

  const rows = await prisma.message.findMany({
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: window.start, lte: window.end },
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
    .map(buildMessageBlock)
    .filter((block) => block.trim().length > 0);

  const linkCount = rows.reduce((sum, row) => sum + row.links.length, 0);
  const audioLinkCount = rows.reduce(
    (sum, row) => sum + row.links.filter((link) => isAudioUrl(link.url)).length,
    0,
  );
  const audioSummaryCount = rows.reduce(
    (sum, row) =>
      sum +
      row.links.filter((link) =>
        link.artifacts.some((artifact) => artifact.kind === "audio_summary" && artifact.status === "success")
      ).length,
    0,
  );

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
  });

  if (blocks.length === 0) {
    await finishReportRun(runId, {
      status: "skipped",
      sourceCount: channels.length,
      messageCount: 0,
      errorMessage: "no_recent_messages",
    });
    logWarn("research_digest", "no_recent_messages", { key, channelCount: channels.length });
    return { ok: false, key, digest: existing, regenerated: false, error: "no_recent_messages" };
  }

  const llmRes = await runMapReduceSummary({
    purpose: "research_digest",
    systemPrompt: researchSystemPrompt(),
    chunkPrompt: researchChunkPrompt(window),
    mergePrompt: researchMergePrompt(window),
    blocks,
    chunkMaxChars: 18_000,
    maxChunkTokens: 1800,
    maxMergeTokens: 3000,
    chunkConcurrency: 4,
    timeoutMs: 80_000,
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
      meta: { linkCount, audioLinkCount, audioSummaryCount },
    });
    logWarn("research_digest", "generation_failed", {
      key,
      error,
      model: llmRes.model,
      provider: llmRes.provider,
      chunkCount: llmRes.chunkCount,
    });
    return {
      ok: false,
      key,
      digest: existing,
      regenerated: false,
      error,
    };
  }

  const digest: CachedResearchDigest = {
    content: llmRes.content.trim(),
    generatedAt: new Date().toISOString(),
    model: llmRes.model,
    window: {
      startIso: window.start.toISOString(),
      endIso: window.end.toISOString(),
      startLabel: window.startLabel,
      endLabel: window.endLabel,
    },
    sourceCount: channels.length,
    messageCount: rows.length,
    chunkCount: llmRes.chunkCount,
    inputTokens: llmRes.inputTokens,
    outputTokens: llmRes.outputTokens,
    cost: llmRes.cost,
    latencyMs: llmRes.latencyMs,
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
    meta: { linkCount, audioLinkCount, audioSummaryCount },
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
  });
  return { ok: true, key, digest, regenerated: true };
}
