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

export function stripFeishuPlaceholder(text: string, hasImages = false): string {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .filter((line) => !FEISHU_PLACEHOLDERS.has(line.trim()))
    .map((line) => (hasImages ? stripTrailingImageMarker(line) : line));
  return lines.join("\n").trim();
}

/**
 * 行尾的「图片」—— 飞书给那张图的占位符，和文字同一行。
 *
 * 只在这条消息确实带图时才删：「他给我发了一张图片」这种正常中文不能动，
 * 所以量词搭配（「一张图片」）也保留。
 */
const IMAGE_MARKER_WORD_GUARDS = new Set(["张", "个", "幅", "份", "些", "这", "那", "一", "两", "几"]);

function stripTrailingImageMarker(line: string): string {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith("图片")) return line;
  const head = trimmed.slice(0, -"图片".length).trimEnd();
  if (!head) return line;
  if (IMAGE_MARKER_WORD_GUARDS.has(head[head.length - 1]!)) return line;
  return head;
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

/** 汉字/全角标点 —— 判断两行之间要不要补空格。 */
const CJK_CHAR_RE = /[⺀-鿿豈-﫿︰-﹏＀-￯]/;

/** 行尾出现这些字符，说明这一行是「说完了」，不是被折断的。 */
const HARD_LINE_END_RE = /[。！？!?…；;：:】》」』"')\]】]$/;

/** 行首出现这些，说明下一行是新的条目/标题，不该接上一行。 */
const LIST_LINE_START_RE = /^(?:[·•▪◦*\-—–]|\d+[.、)）]|[（(]\d+[)）]|[【\[]|[一二三四五六七八九十]+[、.])/;

/** 时间戳行 —— 界面上的一行时间，不该跟正文接在一起。 */
const TIMESTAMP_LINE_RE = /(?:\d{1,2}:\d{2}|\d{1,2}[-/月]\d{1,2}日?)\s*$/;
const TIMESTAMP_LINE_START_RE = /^(?:\d{1,2}:\d{2}|\d{1,2}[-/月]\d{1,2}日?)/;

/** 窄列文字的行长区间：比它短是标签/表格，比它长是整行。 */
const CLOCK_WITH_SECONDS_RE = /\d{1,2}(?::\d{2}){2}\s*$/;
const NARROW_LINE_MIN = 4;
const NARROW_LINE_MAX = 40;

function isNarrowProseLine(line: string): boolean {
  const len = line.trim().length;
  return len >= NARROW_LINE_MIN && len <= NARROW_LINE_MAX;
}

/**
 * 两行能不能接成一行。
 *
 * 窄列（竖屏截图、手机页面）里的换行往往落在词中间 ——
 * 「…承诺提 / 供充足流动性」「Big Gap up this morning. U / Open」，
 * 照原样展示就是一堆断头句。
 */
function canReflowJoin(prev: string, next: string): boolean {
  if (!isNarrowProseLine(prev) || !isNarrowProseLine(next)) return false;
  if (HARD_LINE_END_RE.test(prev.trim())) return false;
  if (LIST_LINE_START_RE.test(next.trim())) return false;
  // 界面上的时间戳是一行，不跟正文接
  if (TIMESTAMP_LINE_RE.test(prev.trim()) || CLOCK_WITH_SECONDS_RE.test(prev.trim())) return false;
  if (TIMESTAMP_LINE_START_RE.test(next.trim())) return false;
  // 冒号结尾的多半是引出一串条目，接上去反而乱
  if (/[：:]$/.test(prev.trim())) return false;
  return true;
}

/** 接两行：中文之间不补空格，西文之间补一个空格（英文换行就是词边界）。 */
function joinTwoLines(prev: string, next: string): string {
  const left = prev.trimEnd();
  const right = next.trimStart();
  if (!left || !right) return `${left}${right}`;
  const leftCjk = CJK_CHAR_RE.test(left[left.length - 1]);
  const rightCjk = CJK_CHAR_RE.test(right[0]);
  if (leftCjk || rightCjk) return `${left}${right}`;
  return `${left} ${right}`;
}

/**
 * 把「窄列硬换行」的 OCR 文本回流成正常段落。
 *
 * 竖屏截图（手机页面、聊天截图）里的正文是一列窄字，OCR 会照着列宽断行，
 * 断点常常落在词中间。多图消息里再和别的图拼在一起，就变成
 * 「一半正常换行、一半竖屏换行」（2026-11-27 用户在 /zhibojian 上看到的）。
 *
 * 这里只回流「明显是被折断的行」：同一段里连续的窄行、行尾不是句末标点、
 * 下一行不是新条目。表格（带制表符）、大量短行（表头/标签）的段落原样保留 ——
 * 那种结构是有意义的，接起来反而毁了。
 */
export function reflowOcrText(text: string): string {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return normalized;

  return normalized
    .split(/\n[ \t]*\n+/)
    .map((block) => reflowOcrBlock(block))
    .join("\n\n");
}

function reflowOcrBlock(block: string): string {
  const lines = block
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) return block;
  // 表格（有制表符）不能接
  if (lines.some((line) => line.includes("\t"))) return block;
  // 大量超短行 = 表头/标签列，接起来会毁掉结构
  const tinyRatio = lines.filter((line) => line.length <= 5).length / lines.length;
  if (tinyRatio > 0.4) return block;
  // 只处理中文正文：英文的硬换行往往是有意义的（标题、表格、UI 元素），
  // 断在哪很难判断，乱接的风险比收益大。
  const cjkChars = lines.join("").match(/[⺀-鿿豈-﫿]/g)?.length ?? 0;
  const allChars = lines.join("").replace(/\s/g, "").length;
  if (allChars === 0 || cjkChars / allChars < 0.5) return block;

  const groups: string[][] = [];
  let group: string[] = [];
  for (const line of lines) {
    const prev = group[group.length - 1];
    if (group.length > 0 && prev && canReflowJoin(prev, line)) {
      group.push(line);
      continue;
    }
    if (group.length > 0) groups.push(group);
    group = [line];
  }
  if (group.length > 0) groups.push(group);

  return groups
    .map((item) => item.reduce((acc, line, index) => (index === 0 ? line : joinTwoLines(acc, line)), ""))
    .join("\n");
}

export function appendUniqueOcrText(content: string | null | undefined, ocrTexts: (string | null | undefined)[]): string {
  const usableTexts = ocrTexts.filter((text): text is string => Boolean(text && text.trim()));
  // 带图的消息，正文行尾的「图片」是飞书的图片占位符 —— 展示前清掉。
  // 判据是「这条消息确实有图」：有 OCR 文字就说明有图 ✓；
  // 没有 OCR 文字的（识别失败/还没识别）由采集端入库时清理 ✓。
  let merged = stripFeishuPlaceholder(
    stripHtmlMarkup(normalizeHtmlWhitespace(content ?? "")),
    usableTexts.length > 0,
  ).trim();
  let mergedCompact = compactForDuplicateCheck(merged);

  for (const rawText of ocrTexts) {
    const text = reflowOcrText(stripHtmlMarkup(normalizeHtmlWhitespace(rawText ?? "")).trim());
    if (!text) continue;

    const compact = compactForDuplicateCheck(text);
    if (!compact || mergedCompact.includes(compact)) continue;

    merged = [merged, text].filter(Boolean).join("\n");
    mergedCompact = compactForDuplicateCheck(merged);
  }

  return merged;
}
