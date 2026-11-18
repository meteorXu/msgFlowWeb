import { withCronConversationFallback } from "@/lib/cron-llm";
import { runMapReduceSummary } from "@/lib/map-reduce-summary";
import { logInfo, logWarn } from "@/lib/server-log";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import type { BriefData, BriefMessage, PremarketChannelSummary } from "@/lib/brief-types";

const CHANNEL_SUMMARY_MAX_CHANNELS = Number(process.env.BRIEF_CHANNEL_SUMMARY_MAX_CHANNELS ?? "12");
const CHANNEL_SUMMARY_CONCURRENCY = Number(process.env.BRIEF_CHANNEL_SUMMARY_CONCURRENCY ?? "3");
const CHANNEL_BLOCK_MAX_CHARS = Number(process.env.BRIEF_CHANNEL_SUMMARY_BLOCK_CHARS ?? "12000");
const MESSAGE_BODY_LIMIT = 1_400;
const LINK_TEXT_LIMIT = 2_400;
const KEYWORD_WINDOW_LINE_BEFORE = 2;
const KEYWORD_WINDOW_LINE_AFTER = 12;

const PREMARKET_KEYWORDS = [
  "盘前思路",
  "操作思路",
  "明日思路",
  "今日思路",
  "明日计划",
  "今日计划",
  "盘前",
  "明天",
  "计划",
  "策略",
  "方向",
  "看点",
  "关注",
  "主线",
  "题材",
  "板块",
  "低吸",
  "弱转强",
  "修复",
  "分歧",
  "风险",
];

const CHANNEL_PREMARKET_SYSTEM_PROMPT = [
  "你是A股盘前思路提取助手。",
  "任务是从大V合集频道在指定时间窗口内的消息、OCR和链接正文中，提取即将到来的交易日可用的盘前思路。",
  "重点识别这些关键词附近的内容：盘前思路、操作思路、明日思路、今日思路、明日计划、今日计划、盘前、明天、计划、策略、方向、看点、关注、主线、题材、板块、低吸、弱转强、修复、分歧、风险。",
  "不要输出引流水印、微信号、二维码提示、无信息量寒暄或纯链接说明。",
  "不要编造材料中没有出现的股票、板块、价格或结论。",
  "最终只输出一个 Markdown 小节：### 盘前思路。",
].join("\n");

export interface PremarketChannelSummaryUsage {
  model: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
  chunkCount: number;
}

export interface PremarketChannelSummaryResult extends PremarketChannelSummaryUsage {
  summaries: PremarketChannelSummary[];
}

function clipText(value: string, limit: number): string {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function keywordWindow(text: string, limit: number): string {
  const normalized = text.replace(/\r/g, "\n");
  const lines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return "";

  const selected = new Set<number>();
  for (const [index, line] of lines.entries()) {
    if (!PREMARKET_KEYWORDS.some((keyword) => line.includes(keyword))) continue;
    const start = Math.max(0, index - KEYWORD_WINDOW_LINE_BEFORE);
    const end = Math.min(lines.length - 1, index + KEYWORD_WINDOW_LINE_AFTER);
    for (let i = start; i <= end; i += 1) selected.add(i);
  }

  const focused = selected.size
    ? Array.from(selected).sort((a, b) => a - b).map((index) => lines[index]).join("\n")
    : "";
  return clipText(focused || normalized, limit);
}

function buildLinkMaterial(message: BriefMessage): string {
  return message.links
    .filter((link) => link.fetchStatus === "success" && link.extractedText?.trim())
    .map((link, index) => {
      const text = keywordWindow(link.extractedText ?? "", LINK_TEXT_LIMIT);
      if (!text) return "";
      return [
        `  链接${index + 1}: ${link.urlType} ${link.url}`,
        `  链接正文重点: ${text}`,
      ].join("\n");
    })
    .filter(Boolean)
    .join("\n");
}

function buildChannelBlocks(messages: BriefMessage[]): string[] {
  return messages
    .slice()
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .map((message, index) => {
      const bodyText = appendUniqueOcrText(message.content, message.ocrTexts);
      const body = keywordWindow(bodyText, MESSAGE_BODY_LIMIT);
      const links = buildLinkMaterial(message);
      if (!body && !links) return "";
      return [
        `## 消息 ${index + 1}`,
        `时间: ${message.createdAt}`,
        body ? `正文/OCR重点:\n${body}` : "",
        links,
      ].filter(Boolean).join("\n");
    })
    .filter(Boolean);
}

function buildChunkPrompt(channelName: string, windowLabel: string): string {
  return [
    `频道: ${channelName}`,
    `时间窗口: ${windowLabel}`,
    "请只总结这个频道的盘前思路，输出 Markdown，结构固定且只能有一个标题：",
    "### 盘前思路",
    "- 提取明日/今日交易计划、关注方向、看好/谨慎的板块或个股线索；保留所有有效盘前思路，去重合并相同方向。",
    "- 可以在同一条里简短带上原因，但不要另起“触发依据”或“风险与验证”标题。",
    "如果材料没有盘前思路，只输出：无有效盘前思路。",
  ].join("\n");
}

function buildMergePrompt(channelName: string, windowLabel: string): string {
  return [
    `请合并 ${channelName} 在 ${windowLabel} 的分批摘要。`,
    "保留所有有效盘前思路，去重合并相同方向。",
    "只使用一个 Markdown 标题：### 盘前思路。",
    "不要输出引流水印、微信号或二维码提示。",
  ].join("\n");
}

function groupMessagesByChannel(data: BriefData): Array<{ channelId: string; channelName: string; messages: BriefMessage[] }> {
  const grouped = new Map<string, { channelId: string; channelName: string; messages: BriefMessage[] }>();
  for (const message of data.bigVMessages) {
    const key = message.channelId || message.channelName;
    const item = grouped.get(key) ?? {
      channelId: message.channelId,
      channelName: message.channelName,
      messages: [],
    };
    item.messages.push(message);
    grouped.set(key, item);
  }
  return Array.from(grouped.values())
    .sort((a, b) => b.messages.length - a.messages.length)
    .slice(0, CHANNEL_SUMMARY_MAX_CHANNELS);
}

async function runPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
) {
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export async function generatePremarketChannelSummaries(data: BriefData): Promise<PremarketChannelSummaryResult> {
  const channels = groupMessagesByChannel(data);
  const summaries: PremarketChannelSummary[] = [];
  const usage: PremarketChannelSummaryUsage = {
    model: "",
    provider: "",
    inputTokens: 0,
    outputTokens: 0,
    cost: 0,
    latencyMs: 0,
    chunkCount: 0,
  };
  const windowLabel = `${data.window.startLabel} ~ ${data.window.endLabel}(Asia/Shanghai)`;

  logInfo("brief_channel_premarket", "channels_prepared", {
    channelCount: channels.length,
    windowStart: data.window.startIso,
    windowEnd: data.window.endIso,
  });

  await runPool(channels, CHANNEL_SUMMARY_CONCURRENCY, async (channel) => {
    const blocks = buildChannelBlocks(channel.messages);
    if (!blocks.length) return;
    const result = await runMapReduceSummary({
      llmOverrides: withCronConversationFallback({ channelId: channel.channelId }),
      purpose: "brief_today_channel_premarket",
      systemPrompt: CHANNEL_PREMARKET_SYSTEM_PROMPT,
      chunkPrompt: buildChunkPrompt(channel.channelName, windowLabel),
      mergePrompt: buildMergePrompt(channel.channelName, windowLabel),
      blocks,
      chunkMaxChars: CHANNEL_BLOCK_MAX_CHARS,
      // 给足预算：M3.1 的思考和正文共用 max_tokens，给小了正文会被挤没
      maxChunkTokens: 8_000,
      maxMergeTokens: 8_000,
      chunkConcurrency: 2,
      temperature: 0.25,
      timeoutMs: 240_000,
    });

    usage.inputTokens += result.inputTokens;
    usage.outputTokens += result.outputTokens;
    usage.cost += result.cost;
    usage.latencyMs += result.latencyMs;
    usage.chunkCount += result.chunkCount;
    usage.model = result.model || usage.model;
    usage.provider = result.provider || usage.provider;

    if (!result.ok || !result.content.trim() || result.content.includes("无有效盘前思路")) {
      logWarn("brief_channel_premarket", "channel_summary_skipped", {
        channelId: channel.channelId,
        channelName: channel.channelName,
        ok: result.ok,
        error: result.error,
      });
      return;
    }

    summaries.push({
      channelId: channel.channelId,
      channelName: channel.channelName,
      messageCount: channel.messages.length,
      summary: result.content.trim(),
    });
  });

  summaries.sort((a, b) => a.channelName.localeCompare(b.channelName, "zh-Hans-CN"));
  return { summaries, ...usage };
}
