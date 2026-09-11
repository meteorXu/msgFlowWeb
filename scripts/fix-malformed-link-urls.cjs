const path = require("path");
const dotenv = require("dotenv");
const { PrismaClient } = require("@prisma/client");

dotenv.config({ path: path.join(__dirname, "..", ".env.local") });

const prisma = new PrismaClient();

const ATTACHMENT_META_SUFFIX_RE = /[,，](?:fileName|filename|name|objectName|downloadName|attname)\s*=.*$/i;
const TRAILING_URL_PUNCTUATION_RE = /[),.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u300b\u3011\u201d\u2019]+$/;
const URL_FIELD_PATTERNS = [",fileName=", ",filename=", ",name=", ",objectName=", ",downloadName=", ",attname="];

function cleanLinkUrl(rawUrl) {
  return String(rawUrl || "")
    .trim()
    .replace(ATTACHMENT_META_SUFFIX_RE, "")
    .replace(/&amp;/gi, "&")
    .replace(TRAILING_URL_PUNCTUATION_RE, "");
}

function containsMalformedSuffix(value) {
  const text = String(value || "");
  return URL_FIELD_PATTERNS.some((pattern) => text.includes(pattern));
}

function sanitizeLinkArrayJson(rawJson) {
  if (!rawJson) return { changed: false, json: rawJson, count: 0 };
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { changed: false, json: rawJson, count: 0 };
  }
  if (!Array.isArray(parsed)) return { changed: false, json: rawJson, count: 0 };
  let changed = false;
  let count = 0;
  const next = parsed.map((item) => {
    if (!item || typeof item !== "object" || typeof item.url !== "string") return item;
    const cleaned = cleanLinkUrl(item.url);
    if (cleaned && cleaned !== item.url) {
      changed = true;
      count += 1;
      return { ...item, url: cleaned };
    }
    return item;
  });
  return { changed, json: changed ? JSON.stringify(next) : rawJson, count };
}

async function fixMessageLinks() {
  const rows = await prisma.messageLink.findMany({
    where: {
      OR: URL_FIELD_PATTERNS.map((pattern) => ({ url: { contains: pattern } })),
    },
    select: { id: true, messageId: true, url: true },
  });

  let updated = 0;
  let deleted = 0;
  let skipped = 0;

  for (const row of rows) {
    const cleaned = cleanLinkUrl(row.url);
    if (!cleaned || cleaned === row.url) {
      skipped += 1;
      continue;
    }
    const existing = await prisma.messageLink.findFirst({
      where: {
        messageId: row.messageId,
        url: cleaned,
        NOT: { id: row.id },
      },
      select: { id: true },
    });
    if (existing) {
      await prisma.messageLink.delete({ where: { id: row.id } });
      deleted += 1;
      continue;
    }
    await prisma.messageLink.update({
      where: { id: row.id },
      data: { url: cleaned },
    });
    updated += 1;
  }

  return { scanned: rows.length, updated, deleted, skipped };
}

async function fixMessageHistory() {
  const rows = await prisma.messageHistory.findMany({
    where: {
      OR: URL_FIELD_PATTERNS.map((pattern) => ({ linksJson: { contains: pattern } })),
    },
    select: { id: true, linksJson: true },
  });

  let updatedRows = 0;
  let fixedLinks = 0;

  for (const row of rows) {
    const result = sanitizeLinkArrayJson(row.linksJson);
    if (!result.changed) continue;
    await prisma.messageHistory.update({
      where: { id: row.id },
      data: { linksJson: result.json },
    });
    updatedRows += 1;
    fixedLinks += result.count;
  }

  return { scanned: rows.length, updatedRows, fixedLinks };
}

async function fixStockFactEvidence() {
  const rows = await prisma.stockFactEvidence.findMany({
    where: {
      OR: URL_FIELD_PATTERNS.map((pattern) => ({ linksJson: { contains: pattern } })),
    },
    select: { id: true, linksJson: true },
  });

  let updatedRows = 0;
  let fixedLinks = 0;

  for (const row of rows) {
    const result = sanitizeLinkArrayJson(row.linksJson);
    if (!result.changed) continue;
    await prisma.stockFactEvidence.update({
      where: { id: row.id },
      data: { linksJson: result.json },
    });
    updatedRows += 1;
    fixedLinks += result.count;
  }

  return { scanned: rows.length, updatedRows, fixedLinks };
}

async function main() {
  console.log("[fix-links] DATABASE_URL =", process.env.DATABASE_URL || "(missing)");
  const [messageLinkSummary, historySummary, evidenceSummary] = await Promise.all([
    fixMessageLinks(),
    fixMessageHistory(),
    fixStockFactEvidence(),
  ]);

  console.log("[fix-links] MessageLink", messageLinkSummary);
  console.log("[fix-links] MessageHistory.linksJson", historySummary);
  console.log("[fix-links] StockFactEvidence.linksJson", evidenceSummary);
}

main()
  .catch((error) => {
    console.error("[fix-links] failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
