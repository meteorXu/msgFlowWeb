import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { hasIngestMessagePayload, parseImageEntries, parseIngestRequest, parseLinkEntries } from "@/lib/ingest-payload";
import { logError, logInfo, requestId } from "@/lib/server-log";
import { appendUniqueOcrText, normalizeHtmlWhitespace } from "@/lib/text-normalize";
import { publishChannelEvent } from "@/lib/redis-pubsub";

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
    const parsedPayload = parseIngestRequest(await req.json());

    if (!parsedPayload.ok) {
      logInfo("ingest", "invalid_payload", {
        reqId,
        ...parsedPayload.details,
      });
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const { channelId, messages } = parsedPayload.value;

    logInfo("ingest", "request_received", {
      reqId,
      channelId,
      total: messages.length,
      withLinks: messages.filter((msg) => parseLinkEntries(msg.links).length > 0).length,
      withImages: messages.filter((msg) => parseImageEntries(msg.images).length > 0).length,
    });

    const validMessages = messages.filter((msg) => Boolean(msg.feishuMsgId && hasIngestMessagePayload(msg)));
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
          content: cleanPromotionalContent(String(msg.content ?? "")),
          createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
          images: imageKeys.length > 0 ? JSON.stringify(imageKeys) : null,
          imageEntries,
          linkEntries,
        };
      })
      .filter((msg) => msg.content.length > 0 || msg.imageEntries.length > 0 || msg.linkEntries.length > 0);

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

    // 有新消息或内容更新 → 推送实时信号给正在看该频道的 SSE 连接(best-effort,不影响返回)。
    // 注意:全能的野人等图片群的正文是 OCR 补写,走的是 UPDATE(newCount=0,
    // updatedImageCount/updatedMessageCount>0),所以更新也要推,否则补上的文字不会实时显示。
    if (newCount > 0 || updatedMessageCount > 0 || updatedImageCount > 0) {
      try {
        await publishChannelEvent(channelId, {
          type: "new",
          count: newCount,
          updated: updatedMessageCount + updatedImageCount,
        });
      } catch {
        // 推送失败时客户端仍有 badge 轮询兜底。
      }
    }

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
