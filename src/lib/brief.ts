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
import { appendUniqueOcrText } from "./text-normalize";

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
  mode?: "llm" | "bigv_docx";
  validationChecklist?: PremarketValidationItem[];
}

export interface PremarketValidationItem {
  id: string;
  label: string;
  thesis: string;
  evidenceHint: string;
  horizon: "intraday" | "1d" | "3d";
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

const TRAILING_URL_PUNCTUATION_RE = /[),.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u300b\u3011\u201d\u2019]+$/;

function cleanSourceUrl(url: string): string {
  return url.trim().replace(TRAILING_URL_PUNCTUATION_RE, "");
}

function uniqueSourceUrls(links: { url: string }[]): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const link of links) {
    const url = cleanSourceUrl(link.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function buildBigVSourceIndex(data: Awaited<ReturnType<typeof gatherBriefData>>): string {
  if (!data.bigVMessages.length) return "";
  const items = data.bigVMessages.map((message, index) => {
    const lines = message.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const title = lines.slice(0, 2).join(" ").slice(0, 120) || "未命名材料";
    const links = uniqueSourceUrls(message.links)
      .map((url, linkIndex) => `[链接${linkIndex + 1}](${url})`)
      .join(" ");
    return [
      `- 大V-${index + 1}《${title}》 ${message.createdAt}`,
      links ? `  原文链接: ${links}` : "",
      `  原文: ${message.content.trim()}`,
    ].filter(Boolean).join("\n");
  });
  return `\n\n## 大V合集原文索引\n${items.join("\n\n")}`;
}

function normalizeBriefText(content: string): string {
  return content.replace(/\r/g, "\n");
}

function detectHorizon(text: string): PremarketValidationItem["horizon"] {
  if (/(盘中|开盘后|上午|早盘|即时)/.test(text)) return "intraday";
  if (/(明日|次日|当天|今天|今日|午后)/.test(text)) return "1d";
  return "3d";
}

export function buildPremarketValidationChecklist(content: string): PremarketValidationItem[] {
  const text = normalizeBriefText(content);
  const sections = text.split(/\n## /).map((part, index) => (index === 0 ? part : `## ${part}`));
  const candidates: PremarketValidationItem[] = [];
  const patterns = [
    { label: "开盘强弱", regex: /(?:开盘|盘前|早盘).{0,40}(?:强势|弱势|分歧|承压|超预期|低于预期)/g },
    { label: "板块轮动", regex: /(?:板块|赛道|产业链).{0,50}(?:轮动|扩散|回流|发酵|退潮|接力)/g },
    { label: "催化兑现", regex: /(?:催化|发布|公告|落地|签约|中标).{0,50}(?:兑现|验证|确认|被证伪|延迟)/g },
    { label: "风险验证", regex: /(?:风险|分歧|压力|监管|减持).{0,50}(?:扩大|缓解|升级|消化|发酵)/g },
    { label: "情绪延续", regex: /(?:情绪|热度|承接|抢筹|分歧).{0,50}(?:延续|降温|回落|修复|加强)/g },
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern.regex)?.[0];
    if (!match) continue;
    candidates.push({
      id: cryptoHash(`${pattern.label}:${match}`),
      label: pattern.label,
      thesis: match.slice(0, 90),
      evidenceHint: match.slice(0, 120),
      horizon: detectHorizon(match),
    });
  }

  if (candidates.length > 0) return candidates.slice(0, 6);

  const fallback = sections
    .slice(1)
    .flatMap((section) =>
      section
        .split(/\n+/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith("-") || line.startsWith("1.") || line.startsWith("2.")),
    )
    .slice(0, 5)
    .map((line, index) => ({
      id: cryptoHash(`fallback:${index}:${line}`),
      label: "待验证",
      thesis: line.replace(/^[-\d.\s]+/, "").slice(0, 90),
      evidenceHint: line.slice(0, 120),
      horizon: detectHorizon(line),
    }));

  return fallback;
}

function cryptoHash(value: string): string {
  return value
    .split("")
    .reduce((hash, char) => {
      const code = char.charCodeAt(0);
      return ((hash << 5) - hash + code) | 0;
    }, 0)
    .toString(36)
    .replace(/^-/, "n");
}

interface BigVDocxDocument {
  title: string;
  url: string;
  createdAt: string;
  text: string;
}

function isInsideBriefWindow(createdAt: string, window: CachedBrief["window"]): boolean {
  const messageTime = Date.parse(createdAt);
  const start = Date.parse(window.startIso);
  const end = Date.parse(window.endIso);
  if (!Number.isFinite(messageTime) || !Number.isFinite(start) || !Number.isFinite(end)) return false;
  return messageTime >= start && messageTime < end;
}

function collectBigVDocxDocuments(data: Awaited<ReturnType<typeof gatherBriefData>>): BigVDocxDocument[] {
  const docs: BigVDocxDocument[] = [];
  const seen = new Set<string>();

  for (const message of data.bigVMessages) {
    if (!isInsideBriefWindow(message.createdAt, data.window)) continue;

    const title = message.content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 2)
      .join(" ")
      .slice(0, 120);

    for (const link of message.links) {
      if (link.urlType !== "docx" || link.fetchStatus !== "success" || !link.extractedText?.trim()) continue;
      const key = `${cleanSourceUrl(link.url)}:${link.extractedText.length}`;
      if (seen.has(key)) continue;
      seen.add(key);
      docs.push({
        title: title || "大V合集 DOCX",
        url: cleanSourceUrl(link.url),
        createdAt: message.createdAt,
        text: link.extractedText.trim(),
      });
    }
  }

  return docs;
}

function buildBigVDocxBriefContent(docs: BigVDocxDocument[]): string {
  const blocks = docs.map((doc, index) => {
    const linkLine = doc.url ? `原文链接: [DOCX ${index + 1}](${doc.url})` : "";
    return [
      `### ${doc.title}`,
      `消息时间: ${doc.createdAt}`,
      linkLine,
      "",
      "```text",
      doc.text,
      "```",
    ].filter((line) => line !== "").join("\n");
  });

  return [
    "## 大V合集 DOCX 原文",
    "检测到数据窗口内大V合集已有 docx 盘前资料，以下内容按文档原文展示，未进行 LLM 改写。",
    "",
    ...blocks,
  ].join("\n\n");
}

const BRIEF_SINGLE_CALL_MAX_CHARS = 32_000;
const BRIEF_CHUNK_MAX_CHARS = 16_000;
const CHANNEL_FALLBACK_SNIPPET_LIMIT = 180;
const URL_TOKEN_RE = /https?:\/\/[^\s)）\]】>"'，。！？；、]+/gi;

function isBigVChannelName(name: string): boolean {
  return /大V合集|大v合集|大Ｖ合集/i.test(name);
}

function clipText(value: string, limit: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function buildChannelFallbackSummary(
  messages: Awaited<ReturnType<typeof gatherBriefData>>["messages"],
): string {
  const isBigV = messages.some((message) => isBigVChannelName(message.channelName));
  const linkSummaries = messages
    .flatMap((message) => message.links)
    .filter((link) => link.fetchStatus === "success" && link.extractedText && !(isBigV && link.urlType === "docx"))
    .map((link) => summarizeExtractedLinkText(link.extractedText ?? ""))
    .filter(Boolean);
  if (linkSummaries.length > 0) {
    return linkSummaries.slice(0, 3).join("；");
  }

  const snippets = messages
    .map((message) =>
      clipText(
        appendUniqueOcrText(message.content, message.ocrTexts)
          .replace(URL_TOKEN_RE, "")
          .replace(/[()（）]+/g, " "),
        CHANNEL_FALLBACK_SNIPPET_LIMIT,
      )
    )
    .filter(Boolean)
    .slice(0, 3);
  return snippets.join("；");
}

function summarizeExtractedLinkText(text: string): string {
  const lines = text
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
  const segments: string[] = [];
  for (let index = 0; index < lines.length && segments.length < 6; index += 1) {
    const title = lines[index];
    const next = lines[index + 1] ?? "";
    const body = lines[index + 2] ?? "";
    if (title.length <= 20 && body.length >= 30) {
      segments.push(`${title}：${next ? `${next}；` : ""}${clipText(body, CHANNEL_FALLBACK_SNIPPET_LIMIT)}`);
      index += 2;
    } else if (title.length >= 30) {
      segments.push(clipText(title, CHANNEL_FALLBACK_SNIPPET_LIMIT));
    }
  }
  return segments.join("；");
}

function ensureChannelCoverage(
  content: string,
  data: Awaited<ReturnType<typeof gatherBriefData>>,
): string {
  const allMessages = [...data.bigVMessages, ...data.messages];
  const byChannel = new Map<string, typeof allMessages>();
  for (const message of allMessages) {
    const messages = byChannel.get(message.channelName) ?? [];
    messages.push(message);
    byChannel.set(message.channelName, messages);
  }

  const missingLines = Array.from(byChannel.entries())
    .filter(([channelName]) => !content.includes(channelName))
    .map(([channelName, messages]) => {
      const summary = buildChannelFallbackSummary(messages);
      return summary ? `- **${channelName}**：${summary}` : "";
    })
    .filter(Boolean);

  if (missingLines.length === 0) return content;

  const coverage = missingLines.join("\n");
  const heading = "## 各渠道明日看法";
  const index = content.indexOf(heading);
  if (index < 0) {
    return `${heading}\n${coverage}\n\n${content}`;
  }
  const insertAt = index + heading.length;
  return `${content.slice(0, insertAt)}\n${coverage}${content.slice(insertAt)}`;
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
      timeoutMs: 90_000,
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
    maxChunkTokens: 2200,
    maxMergeTokens: 5000,
    chunkConcurrency: 3,
    temperature: 0.3,
    timeoutMs: 90_000,
  });
}

export async function generateTodayBrief(
  opts: { now?: Date; endAt?: Date } = {},
): Promise<GenerateBriefResult> {
  const now = opts.now ?? new Date();
  const data = await gatherBriefData(now, { endAt: opts.endAt });
  const messages = buildBriefMessages(data);
  const promptChars = messages.reduce((sum, message) => sum + message.content.length, 0);
  const linkCount = [...data.bigVMessages, ...data.messages].reduce((sum, message) => sum + message.links.length, 0);

  logInfo("brief", "input_prepared", {
    channelCount: data.source.channelCount,
    messageCount: data.source.messageCount,
    linkCount,
    promptChars,
    windowStart: data.window.startIso,
    windowEnd: data.window.endIso,
  });

  const bigVDocxDocuments = collectBigVDocxDocuments(data);
  if (bigVDocxDocuments.length > 0) {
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

  const llmRes = await generateBriefContent(data);

  if (!llmRes.ok) {
    logWarn("brief", "llm_failed", {
      error: llmRes.error,
      provider: llmRes.provider,
      model: llmRes.model,
      latencyMs: llmRes.latencyMs,
      chunkCount: llmRes.chunkCount,
    });
    return {
      ok: false,
      brief: null,
      error: llmRes.error,
      regenerated: false,
    };
  }

  if (!llmRes.content.trim()) {
    logWarn("brief", "empty_content", {
      provider: llmRes.provider,
      model: llmRes.model,
      latencyMs: llmRes.latencyMs,
    });
    return {
      ok: false,
      brief: null,
      error: "LLM 返回内容为空",
      regenerated: false,
    };
  }

  const coveredContent = ensureChannelCoverage(llmRes.content.trim(), data);
  const content = `${coveredContent}${buildBigVSourceIndex(data)}`;
  const validationChecklist = buildPremarketValidationChecklist(content);

  const result = {
    ok: true,
    brief: {
      content,
      generatedAt: new Date().toISOString(),
      model: llmRes.model,
      window: data.window,
      inputTokens: llmRes.inputTokens,
      outputTokens: llmRes.outputTokens,
      cost: llmRes.cost,
      latencyMs: llmRes.latencyMs,
      chunkCount: llmRes.chunkCount,
      sourceCount: data.source.channelCount,
      messageCount: data.source.messageCount,
      linkCount,
      promptChars,
      mode: "llm" as const,
      validationChecklist,
    },
    regenerated: true,
  };
  logInfo("brief", "generated", {
    model: result.brief.model,
    inputTokens: result.brief.inputTokens,
    outputTokens: result.brief.outputTokens,
    latencyMs: result.brief.latencyMs,
    chunkCount: result.brief.chunkCount,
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
