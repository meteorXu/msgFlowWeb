#!/usr/bin/env node

const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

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
const HTML_NOISE_RE = /<\/?[A-Za-z][^>]*>|(?:&lt;|&gt;|&nbsp;|&#(?:x[a-f0-9]+|\d+);)|\b(?:style|class|id|width|height|align|src|alt)\s*=/i;

function decodeHtmlEntities(text) {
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

function decodeEmbeddedAttribute(value) {
  const decoded = decodeHtmlEntities(value);
  try {
    return decodeURIComponent(decoded);
  } catch {
    return decoded;
  }
}

function selfClosingTagToText(_match, tagName, attrs) {
  if (tagName.toLowerCase() === "img") return "";
  const title = String(attrs || "").match(/\b(?:title|alt|label|text|value)\s*=\s*(['"])([\s\S]*?)\1/i)?.[2];
  const href = String(attrs || "").match(HTML_HREF_RE)?.[2];
  const semanticText = title || href;
  return semanticText ? ` ${decodeEmbeddedAttribute(semanticText)} ` : "";
}

function stripHtmlMarkup(input) {
  let value = String(input || "").replace(/\r\n?/g, "\n");
  for (let pass = 0; pass < 2; pass += 1) {
    value = decodeHtmlEntities(value)
      .replace(HTML_COMMENT_RE, "")
      .replace(HTML_DROP_BLOCK_RE, "")
      .replace(HTML_IMAGE_RE, "")
      .replace(HTML_BREAK_RE, "\n")
      .replace(HTML_BLOCK_OPEN_RE, "\n")
      .replace(HTML_BLOCK_CLOSE_RE, "\n")
      .replace(HTML_ANCHOR_OPEN_RE, (_match, attrs) => {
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

function classifyChange(before, after) {
  const kinds = [];
  if (/<(?:div|span|p|br|strong|em|a|img|[a-z][^>]*)\b|<\//i.test(before)) kinds.push("html_tag");
  if (/\b(?:style|class|id|width|height|align|src|alt)\s*=/i.test(before)) kinds.push("style_attribute");
  if (/<(?:script|style|noscript|template|svg|iframe|object|textarea)\b/i.test(before)) kinds.push("non_content_node");
  if (/&(?:nbsp|amp|lt|gt|quot|apos);|&#(?:x[a-f0-9]+|\d+);/i.test(before)) kinds.push("html_entity");
  return kinds.length ? kinds : [before !== after ? "text_normalization" : "unchanged"];
}

function cleanImageJson(raw) {
  if (typeof raw !== "string" || !raw) return raw;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return raw;
    let changed = false;
    const cleaned = parsed.map((item) => {
      if (!item || typeof item !== "object" || typeof item.ocrText !== "string") return item;
      if (!HTML_NOISE_RE.test(item.ocrText)) return item;
      const ocrText = stripHtmlMarkup(item.ocrText);
      if (ocrText === item.ocrText) return item;
      changed = true;
      return { ...item, ocrText };
    });
    return changed ? JSON.stringify(cleaned) : raw;
  } catch {
    return raw;
  }
}

function needsMarkupRepair(value) {
  return typeof value === "string" && HTML_NOISE_RE.test(value);
}

function parseArgs(argv) {
  const args = { days: 7, apply: false, sample: 20 };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--apply") args.apply = true;
    else if (argv[i] === "--days") args.days = Math.max(1, Number(argv[++i] || 7));
    else if (argv[i] === "--sample") args.sample = Math.max(0, Number(argv[++i] || 20));
  }
  return args;
}

function addHit(report, kind, row, field, before, after) {
  const kinds = classifyChange(before, after);
  for (const changeKind of kinds) report.byKind[changeKind] = (report.byKind[changeKind] || 0) + 1;
  const tableField = `${kind}.${field}`;
  report.byTableField[tableField] = (report.byTableField[tableField] || 0) + 1;
  for (const match of String(before).matchAll(/<([A-Za-z][\w:-]*)\b/gi)) {
    const tagName = match[1].toLowerCase();
    report.byTag[tagName] = (report.byTag[tagName] || 0) + 1;
  }
  report.totalHits += 1;
  if (report.samples.length < report.sampleLimit) {
    report.samples.push({
      table: kind,
      id: row.id,
      feishuMsgId: row.feishuMsgId,
      channelId: row.channelId,
      field,
      kinds,
      before: String(before).slice(0, 500),
      after: String(after).slice(0, 500),
    });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cutoff = new Date(Date.now() - args.days * 24 * 60 * 60 * 1000);
  const report = {
    cutoff: cutoff.toISOString(),
    apply: args.apply,
    sampleLimit: args.sample,
    scanned: { messages: 0, histories: 0, images: 0 },
    updated: { messages: 0, histories: 0, images: 0 },
    totalHits: 0,
    byKind: {},
    byTableField: {},
    byTag: {},
    samples: [],
  };

  const [messages, histories, images] = await Promise.all([
    prisma.message.findMany({
      where: { createdAt: { gte: cutoff } },
      select: { id: true, feishuMsgId: true, channelId: true, content: true, images: true },
    }),
    prisma.messageHistory.findMany({
      where: { messageCreatedAt: { gte: cutoff } },
      select: { id: true, feishuMsgId: true, channelId: true, content: true, images: true, imagesJson: true },
    }),
    prisma.messageImage.findMany({
      where: { message: { createdAt: { gte: cutoff } } },
      select: { id: true, imageKey: true, ocrText: true, message: { select: { feishuMsgId: true, channelId: true } } },
    }),
  ]);
  report.scanned = { messages: messages.length, histories: histories.length, images: images.length };

  const updates = [];
  for (const row of messages) {
    const after = stripHtmlMarkup(row.content);
    const afterImages = cleanImageJson(row.images);
    const data = {};
    if (after !== row.content && needsMarkupRepair(row.content)) {
      addHit(report, "Message", row, "content", row.content, after);
      data.content = after;
    }
    if (afterImages !== row.images) {
      addHit(report, "Message", row, "images", row.images, afterImages);
      data.images = afterImages;
    }
    if (Object.keys(data).length > 0) {
      updates.push({ model: "message", id: row.id, data });
    }
  }

  for (const row of histories) {
    const afterContent = stripHtmlMarkup(row.content);
    const afterImages = cleanImageJson(row.images);
    const afterImagesJson = cleanImageJson(row.imagesJson);
    const data = { content: afterContent, images: afterImages, imagesJson: afterImagesJson };
    if (afterContent !== row.content && needsMarkupRepair(row.content)) {
      addHit(report, "MessageHistory", row, "content", row.content, afterContent);
    }
    if (afterImages !== row.images) {
      addHit(report, "MessageHistory", row, "images", row.images, afterImages);
    }
    if (afterImagesJson !== row.imagesJson) {
      addHit(report, "MessageHistory", row, "imagesJson", row.imagesJson, afterImagesJson);
    }
    if (afterContent !== row.content || afterImages !== row.images || afterImagesJson !== row.imagesJson) {
      updates.push({ model: "history", id: row.id, data });
    }
  }

  for (const row of images) {
    if (typeof row.ocrText !== "string") continue;
    const after = stripHtmlMarkup(row.ocrText);
    if (after !== row.ocrText && needsMarkupRepair(row.ocrText)) {
      addHit(report, "MessageImage", {
        id: row.id,
        feishuMsgId: row.message.feishuMsgId,
        channelId: row.message.channelId,
      }, "ocrText", row.ocrText, after);
      updates.push({ model: "image", id: row.id, data: { ocrText: after } });
    }
  }

  if (args.apply && updates.length > 0) {
    for (const update of updates) {
      if (update.model === "message") await prisma.message.update({ where: { id: update.id }, data: update.data });
      else if (update.model === "history") await prisma.messageHistory.update({ where: { id: update.id }, data: update.data });
      else await prisma.messageImage.update({ where: { id: update.id }, data: update.data });
      const counter = update.model === "message"
        ? "messages"
        : update.model === "history"
          ? "histories"
          : "images";
      report.updated[counter] += 1;
    }
  }

  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
