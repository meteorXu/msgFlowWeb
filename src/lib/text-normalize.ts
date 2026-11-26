export function normalizeHtmlWhitespace(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&#160;/gi, " ")
    .replace(/&#x[aA]0;/g, " ")
    .replace(/\u00a0/g, " ");
}

const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const HTML_DROP_BLOCK_RE =
  /<(?:script|style|noscript|template|svg|iframe|object|textarea)\b[^>]*>[\s\S]*?<\/(?:script|style|noscript|template|svg|iframe|object|textarea)\s*>/gi;
const HTML_IMAGE_RE = /<img\b[^>]*>/gi;
const HTML_BREAK_RE = /<br\s*\/?>/gi;
const HTML_BLOCK_OPEN_RE =
  /<(?:address|article|aside|blockquote|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\b[^>]*>/gi;
const HTML_BLOCK_CLOSE_RE =
  /<\/(?:address|article|aside|blockquote|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)\s*>/gi;
const HTML_TAG_RE = /<\/?[A-Za-z][^>]*>/gi;
const HTML_ANCHOR_OPEN_RE = /<a\b([^>]*)>/gi;
const HTML_HREF_RE = /\bhref\s*=\s*(['"])([\s\S]*?)\1/i;
const HTML_SELF_CLOSING_RE = /<([A-Za-z][\w:-]*)\b([^>]*)\/\s*>/gi;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&#160;/gi, " ")
    .replace(/&#x[aA]0;/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function decodeEmbeddedAttribute(value: string): string {
  const decoded = decodeHtmlEntities(value);
  try {
    return decodeURIComponent(decoded);
  } catch {
    return decoded;
  }
}

function selfClosingTagToText(_match: string, tagName: string, attrs: string): string {
  if (tagName.toLowerCase() === "img") return "";
  const title = String(attrs || "").match(/\b(?:title|alt|label|text|value)\s*=\s*(['"])([\s\S]*?)\1/i)?.[2];
  const href = String(attrs || "").match(HTML_HREF_RE)?.[2];
  const semanticText = title || href;
  return semanticText ? ` ${decodeEmbeddedAttribute(semanticText)} ` : "";
}

export function stripHtmlMarkup(text: string): string {
  let value = String(text ?? "").replace(/\r\n?/g, "\n");

  // Decode escaped tags first, then repeat to handle doubly encoded markup.
  for (let pass = 0; pass < 2; pass += 1) {
    value = decodeHtmlEntities(value)
      .replace(HTML_COMMENT_RE, "")
      .replace(HTML_DROP_BLOCK_RE, "")
      .replace(HTML_IMAGE_RE, "")
      .replace(HTML_BREAK_RE, "\n")
      .replace(HTML_BLOCK_OPEN_RE, "\n")
      .replace(HTML_BLOCK_CLOSE_RE, "\n")
      .replace(HTML_ANCHOR_OPEN_RE, (_match, attrs: string) => {
        const href = String(attrs || "").match(HTML_HREF_RE)?.[2];
        return href ? ` ${decodeEmbeddedAttribute(href)} ` : "";
      })
      .replace(HTML_SELF_CLOSING_RE, selfClosingTagToText)
      .replace(HTML_TAG_RE, "");
  }

  return decodeHtmlEntities(value)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const IMAGE_PLACEHOLDER_BLOCK_RE =
  /<div\b[^>]*>\s*<img\b[^>]*src=["']imgs\/[^"']+["'][^>]*>\s*<\/div>/gi;
const IMAGE_TOOLBAR_RE = /(?:^|\n)\s*(?:回)?收起\s*\|\s*旋转\s*\|\s*查看大图\s*(?=\n|$)/g;

const FEISHU_PLACEHOLDERS = new Set([
  "请升级至最新版本客户端，以查看内容",
  "图片",
]);

export function stripFeishuPlaceholder(text: string): string {
  return String(text ?? "")
    .split(/\r?\n/)
    .filter((line) => !FEISHU_PLACEHOLDERS.has(line.trim()))
    .join("\n")
    .trim();
}

export interface OcrImageEntry {
  ocrText?: unknown;
  ocrStatus?: unknown;
}

/** Return only successful, non-empty OCR text from a serialized image list. */
export function extractSuccessfulOcrFromJson(imagesJson: string | null | undefined): string[] {
  if (!imagesJson) return [];
  try {
    const values = JSON.parse(imagesJson) as unknown;
    if (!Array.isArray(values)) return [];
    return (values as OcrImageEntry[])
      .filter((value) => value?.ocrStatus === "success" && typeof value.ocrText === "string")
      .map((value) => (value.ocrText as string).trim())
      .filter((value) => value.length > 0);
  } catch {
    return [];
  }
}

export function stripImagePlaceholderHtml(text: string): string {
  return String(text ?? "")
    .replace(IMAGE_PLACEHOLDER_BLOCK_RE, "")
    .replace(IMAGE_TOOLBAR_RE, "\n");
}

function compactForDuplicateCheck(text: string): string {
  return normalizeHtmlWhitespace(text).replace(/\s+/g, "");
}

export function appendUniqueOcrText(content: string | null | undefined, ocrTexts: (string | null | undefined)[]): string {
  let merged = stripFeishuPlaceholder(stripHtmlMarkup(normalizeHtmlWhitespace(content ?? ""))).trim();
  let mergedCompact = compactForDuplicateCheck(merged);

  for (const rawText of ocrTexts) {
    const text = stripHtmlMarkup(normalizeHtmlWhitespace(rawText ?? "")).trim();
    if (!text) continue;

    const compact = compactForDuplicateCheck(text);
    if (!compact || mergedCompact.includes(compact)) continue;

    merged = [merged, text].filter(Boolean).join("\n");
    mergedCompact = compactForDuplicateCheck(merged);
  }

  return merged;
}
