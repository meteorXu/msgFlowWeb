import type { CachedBrief } from "./brief";
import type { gatherBriefData } from "./brief-data";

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

export function buildBigVSourceIndex(data: Awaited<ReturnType<typeof gatherBriefData>>): string {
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

export function collectBigVDocxDocuments(data: Awaited<ReturnType<typeof gatherBriefData>>): BigVDocxDocument[] {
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

export function buildBigVDocxBriefContent(docs: BigVDocxDocument[]): string {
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
