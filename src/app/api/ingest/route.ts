import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { logError, logInfo, requestId } from "@/lib/server-log";
import { appendUniqueOcrText, normalizeHtmlWhitespace } from "@/lib/text-normalize";

const PROMO_PATTERNS = [
  /(?:加|添加|联系)\s*(?:微信|vx|v信)\s*[：:]?\s*[A-Za-z0-9_-]{4,}/gi,
  /prp\d*/gi,                       // prp / prp78 / prp787 / prp7878(引流号,从严)
  /[小植]{0,2}物微信\s*[：:]?/g,      // 小植物微信 / 植物微信 / 物微信(OCR 识花变体)
  /微信\s*[：:][A-Za-z0-9]*/g,        // 微信:<紧邻号>(不吃冒号前内容/空格后正文)
  /(?:vx|v信)\s*[：:]/gi,             // VX: / v信:
  /防断更\s*\\?\+?\s*(?:微信|小植物VX)/gi,
  /\b(?:522513733|1980845116)\b/g,
];

function isPromotionalContent(content: string) {
  return PROMO_PATTERNS.some((pattern) => pattern.test(content));
}

function cleanPromotionalContent(content: string) {
  const normalized = normalizeHtmlWhitespace(content);
  return PROMO_PATTERNS.reduce((text, pattern) => text.replace(pattern, ""), normalized).trim();
}

export async function POST(req: NextRequest) {
  const reqId = requestId("ingest");
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) {
    logInfo("ingest", "auth_failed", { reqId });
    return authError;
  }

  try {
    const { channelId, messages } = await req.json() as { channelId?: string; messages?: IngestMessage[] };

    if (!channelId || !messages || !Array.isArray(messages)) {
      logInfo("ingest", "invalid_payload", {
        reqId,
        hasChannelId: Boolean(channelId),
        messagesIsArray: Array.isArray(messages),
      });
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    logInfo("ingest", "request_received", {
      reqId,
      channelId,
      total: messages.length,
      withLinks: messages.filter((msg) => parseLinkEntries(msg.links).length > 0).length,
      withImages: messages.filter((msg) => parseImageEntries(msg.images).length > 0).length,
    });

    const validMessages = messages.filter((msg) => Boolean(msg.feishuMsgId && msg.content));
    const cleanedCount = validMessages.filter((msg) => {
      if (isPromotionalContent(String(msg.content ?? ""))) return true;
      return parseImageEntries(msg.images).some((entry) => isPromotionalContent(entry.ocrText ?? ""));
    }).length;
    if (cleanedCount > 0) {
      logInfo("ingest", "promo_content_cleaned", {
        reqId,
        channelId,
        cleaned: cleanedCount,
      });
    }

    const parsedMessages = validMessages
      .map((msg) => {
        const imageEntries = parseImageEntries(msg.images).map((entry) => ({
          ...entry,
          ocrText: cleanPromotionalContent(entry.ocrText || ""),
        }));
        const imageKeys = imageEntries.map((entry) => entry.imageKey);
        const linkEntries = parseLinkEntries(msg.links);
        return {
          feishuMsgId: msg.feishuMsgId as string,
          content: cleanPromotionalContent(msg.content as string),
          createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
          images: imageKeys.length > 0 ? JSON.stringify(imageKeys) : null,
          imageEntries,
          linkEntries,
        };
      })
      .filter((msg) => msg.content.length > 0);

    const uniqueMessages = Array.from(
      new Map(parsedMessages.map((msg) => [msg.feishuMsgId, msg])).values(),
    );

    const ingestResult = uniqueMessages.length === 0 ? {
      newCount: 0,
      updatedImageCount: 0,
      updatedMessageCount: 0,
    } : await prisma.$transaction(async (tx) => {
      const created = await tx.message.createMany({
        data: uniqueMessages.map((msg) => ({
          channelId,
          feishuMsgId: msg.feishuMsgId,
          content: msg.content,
          images: msg.images,
          createdAt: msg.createdAt,
        })),
        skipDuplicates: true,
      });

      const rows = await tx.message.findMany({
        where: { feishuMsgId: { in: uniqueMessages.map((msg) => msg.feishuMsgId) } },
        select: { id: true, feishuMsgId: true, content: true },
      });
      const idByFeishuMsgId = new Map(rows.map((row) => [row.feishuMsgId, row.id]));
      const messageById = new Map(rows.map((row) => [row.id, row]));
      const imageRows = uniqueMessages.flatMap((msg) => {
        const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
        if (!messageId) return [];
        return msg.imageEntries.map((entry) => ({
          feishuMsgId: msg.feishuMsgId,
          messageId,
          imageKey: entry.imageKey,
          ocrText: entry.ocrText || null,
          ocrStatus: entry.ocrStatus,
        }));
      });
      const linkCandidates = uniqueMessages.flatMap((msg) => {
        const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
        if (!messageId) return [];
        return msg.linkEntries.map((entry) => ({
          messageId,
          url: entry.url,
          urlType: entry.urlType,
          extractedText: entry.extractedText,
          fetchStatus: entry.fetchStatus,
          fetchedAt: entry.fetchStatus === "success" ? new Date() : null,
          errorMessage: entry.errorMessage,
        }));
      });

      let updatedImageCount = 0;
      let updatedMessageCount = 0;
      if (imageRows.length > 0) {
        await tx.messageImage.createMany({
          data: imageRows.map(({ feishuMsgId: _feishuMsgId, ...row }) => row),
          skipDuplicates: true,
        });

        const successfulImageRows = imageRows.filter(
          (row) => row.ocrStatus === "success" && typeof row.ocrText === "string" && row.ocrText.length > 0,
        );
        for (const row of successfulImageRows) {
          const updated = await tx.messageImage.updateMany({
            where: {
              imageKey: row.imageKey,
              OR: [
                { ocrStatus: { not: "success" } },
                { ocrText: null },
                { ocrText: "" },
              ],
            },
            data: {
              ocrText: row.ocrText,
              ocrStatus: "success",
            },
          });
          updatedImageCount += updated.count;
        }
        const ocrTextsByMessageId = new Map<string, string[]>();
        for (const row of successfulImageRows) {
          const text = row.ocrText?.trim();
          if (!text) continue;
          const existing = ocrTextsByMessageId.get(row.messageId) ?? [];
          existing.push(text);
          ocrTextsByMessageId.set(row.messageId, existing);
        }
        for (const [messageId, texts] of ocrTextsByMessageId) {
          const message = messageById.get(messageId);
          if (!message) continue;
          const nextContent = appendUniqueOcrText(message.content, texts);
          if (nextContent === normalizeHtmlWhitespace(message.content)) continue;
          await tx.message.update({
            where: { id: messageId },
            data: { content: nextContent },
          });
          updatedMessageCount += 1;
        }
        if (updatedImageCount > 0) {
          logInfo("ingest", "image_ocr_updated", {
            reqId,
            updated: updatedImageCount,
          });
        }
        if (updatedMessageCount > 0) {
          logInfo("ingest", "message_content_ocr_updated", {
            reqId,
            updated: updatedMessageCount,
          });
        }
      }

      if (linkCandidates.length > 0) {
        const existingLinks = await tx.messageLink.findMany({
          where: {
            OR: linkCandidates.map((link) => ({
              messageId: link.messageId,
              url: link.url,
            })),
          },
          select: { messageId: true, url: true },
        });
        const existingKeys = new Set(existingLinks.map((link) => `${link.messageId}\n${link.url}`));
        const linkRows = linkCandidates.filter((link) => !existingKeys.has(`${link.messageId}\n${link.url}`));
        if (linkRows.length > 0) {
          await tx.messageLink.createMany({ data: linkRows, skipDuplicates: true });
        }
        logInfo("ingest", "links_processed", {
          reqId,
          candidates: linkCandidates.length,
          created: linkRows.length,
          existing: existingLinks.length,
        });
      }

      return {
        newCount: created.count,
        updatedImageCount,
        updatedMessageCount,
      };
    });
    const { newCount, updatedImageCount, updatedMessageCount } = ingestResult;
    const skipCount = messages.length - newCount;

    logInfo("ingest", "request_completed", {
      reqId,
      channelId,
      newCount,
      skipCount,
      updatedImageCount,
      updatedMessageCount,
      cleanedCount,
      total: messages.length,
    });

    return NextResponse.json({
      success: true,
      newCount,
      skipCount,
      updatedImageCount,
      updatedMessageCount,
      total: messages.length,
    });
  } catch (error) {
    logError("ingest", "request_failed", error, { reqId });
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

type ImageEntry = { imageKey: string; ocrText: string; ocrStatus: "success" | "failed" | "pending" };
type LinkEntry = {
  url: string;
  urlType: string;
  extractedText: string | null;
  fetchStatus: string;
  errorMessage: string | null;
};

interface IngestMessage {
  feishuMsgId?: string;
  content?: string;
  images?: string | string[];
  links?: string | string[] | Partial<LinkEntry>[];
  createdAt?: string;
}

function isImageObject(value: unknown): value is Partial<ImageEntry> & { imageKey: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "imageKey" in value &&
    typeof (value as { imageKey?: unknown }).imageKey === "string"
  );
}

function parseImageEntries(images: IngestMessage["images"]): ImageEntry[] {
  const imageEntries: ImageEntry[] = [];
  const appendStringKey = (imageKey: string) => {
    if (imageKey) {
      imageEntries.push({ imageKey, ocrText: "", ocrStatus: "pending" });
    }
  };

  if (typeof images === "string" && images.length > 0) {
    try {
      const parsed = JSON.parse(images);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string") {
            appendStringKey(item);
          } else if (isImageObject(item)) {
            const status = item.ocrStatus;
            imageEntries.push({
              imageKey: item.imageKey,
              ocrText: item.ocrText || "",
              ocrStatus: status === "success" || status === "failed" ? status : "pending",
            });
          }
        }
      }
    } catch {
      return imageEntries;
    }
  } else if (Array.isArray(images)) {
    for (const item of images) {
      if (typeof item === "string") appendStringKey(item);
    }
  }

  return imageEntries;
}

function isLinkObject(value: unknown): value is Partial<LinkEntry> & { url: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "url" in value &&
    typeof (value as { url?: unknown }).url === "string"
  );
}

function normalizeUrlType(url: string, value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 32);
  const lower = url.toLowerCase();
  if (lower.includes("share.note.youdao.com")) return "youdao";
  if (lower.includes(".docx") || lower.endsWith(".docx")) return "docx";
  return "other";
}

function normalizeFetchStatus(value: unknown): string {
  const status = typeof value === "string" ? value.trim() : "";
  return status || "skipped";
}

const TRAILING_URL_PUNCTUATION_RE = /[),.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u300b\u3011\u201d\u2019]+$/;

function cleanLinkUrl(rawUrl: string): string {
  return rawUrl.trim().replace(TRAILING_URL_PUNCTUATION_RE, "");
}

function appendLink(linkEntries: LinkEntry[], rawUrl: string, input?: Partial<LinkEntry>) {
  const url = cleanLinkUrl(rawUrl);
  if (!url || !/^https?:\/\//i.test(url)) return;
  if (linkEntries.some((entry) => entry.url === url)) return;
  linkEntries.push({
    url,
    urlType: normalizeUrlType(url, input?.urlType),
    extractedText: typeof input?.extractedText === "string" ? input.extractedText : null,
    fetchStatus: normalizeFetchStatus(input?.fetchStatus),
    errorMessage: typeof input?.errorMessage === "string" ? input.errorMessage : null,
  });
}

function parseLinkEntries(links: IngestMessage["links"]): LinkEntry[] {
  const linkEntries: LinkEntry[] = [];
  const appendUnknown = (value: unknown) => {
    if (typeof value === "string") {
      appendLink(linkEntries, value);
    } else if (isLinkObject(value)) {
      appendLink(linkEntries, value.url, value);
    }
  };

  if (typeof links === "string" && links.length > 0) {
    try {
      const parsed = JSON.parse(links);
      if (Array.isArray(parsed)) {
        for (const item of parsed) appendUnknown(item);
      } else {
        appendUnknown(parsed);
      }
    } catch {
      appendLink(linkEntries, links);
    }
  } else if (Array.isArray(links)) {
    for (const item of links) appendUnknown(item);
  }

  return linkEntries;
}
