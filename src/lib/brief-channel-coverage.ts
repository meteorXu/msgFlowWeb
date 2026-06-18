import { appendUniqueOcrText } from "./text-normalize";
import type { gatherBriefData } from "./brief-data";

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

export function ensureChannelCoverage(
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
