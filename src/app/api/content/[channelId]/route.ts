import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { logError, logInfo, requestId } from "@/lib/server-log";

type MessageWithOcr = {
  imagesList: { imageKey: string; ocrText: string | null }[];
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
};

function hasOcrImages(message: unknown): message is MessageWithOcr {
  return (
    typeof message === "object" &&
    message !== null &&
    "imagesList" in message &&
    Array.isArray((message as MessageWithOcr).imagesList)
  );
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> }
) {
  const reqId = requestId("content");
  const session = await auth();
  if (!session?.user) {
    logInfo("content_api", "denied", { reqId, reason: "unauthenticated" });
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { channelId } = await params;

    const [access] = await prisma.$queryRaw<{ allowed: boolean }[]>`
      SELECT
        (
          (c."isListed" = true AND s.id IS NOT NULL AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW()))
          OR (${session.user.isVip === true} AND c.category = 'research')
        ) AS allowed
      FROM "Channel" c
      LEFT JOIN "Subscription" s
        ON s."userId" = ${session.user.id}
       AND s."channelId" = c.id
      WHERE c.id = ${channelId}
        AND c."isActive" = true
      LIMIT 1
    `;
    if (!access?.allowed) {
      logInfo("content_api", "denied", { reqId, reason: "forbidden", channelId });
      return new Response("Forbidden", { status: 403 });
    }

    // Get messages for this channel
    const searchParams = req.nextUrl.searchParams;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const pageSize = Math.min(50, Math.max(1, parseInt(searchParams.get("pageSize") || "20", 10)));
    const includeTotal = searchParams.get("includeTotal") === "1";
    const includeOcr = searchParams.get("includeOcr") === "1";
    const targetMessageId = searchParams.get("messageId");

    let effectivePage = page;
    if (targetMessageId) {
      const target = await prisma.message.findFirst({
        where: { id: targetMessageId, channelId },
        select: { createdAt: true },
      });
      if (target) {
        const newerCount = await prisma.message.count({
          where: {
            channelId,
            createdAt: { gt: target.createdAt },
          },
        });
        effectivePage = Math.floor(newerCount / pageSize) + 1;
      }
    }
    const skip = (effectivePage - 1) * pageSize;

    const messagesPromise = includeOcr
      ? prisma.message.findMany({
          where: { channelId },
          orderBy: { createdAt: "desc" },
          skip,
          take: pageSize + 1,
          include: {
            imagesList: {
              where: { ocrStatus: "success" },
              select: { imageKey: true, ocrText: true },
            },
            links: {
              select: { id: true, url: true, urlType: true, fetchStatus: true },
            },
          },
        })
      : prisma.message.findMany({
          where: { channelId },
          orderBy: { createdAt: "desc" },
          skip,
          take: pageSize + 1,
          include: {
            links: {
              select: { id: true, url: true, urlType: true, fetchStatus: true },
            },
          },
        });

    const [messages, total] = await Promise.all([
      messagesPromise,
      includeTotal
        ? prisma.message.count({ where: { channelId } })
        : Promise.resolve(null as number | null),
    ]);
    const hasMore = total !== null ? effectivePage * pageSize < total : messages.length > pageSize;
    const pageMessages = messages.slice(0, pageSize);

    // Append OCR text to message content
    const messagesWithOcr = pageMessages.map((msg) => {
      const ocrTexts = includeOcr
        ? (hasOcrImages(msg) ? msg.imagesList : [])
            .filter((img) => img.ocrText)
            .map((img) => img.ocrText)
        : [];

      let content = msg.content || "";
      if (ocrTexts.length > 0) {
        const ocrCombined = ocrTexts.join("\n");
        content = content ? `${content}\n${ocrCombined}` : ocrCombined;
      }

      return {
        ...msg,
        content,
        imagesList: undefined, // Don't expose internal structure
      };
    });

    logInfo("content_api", "completed", {
      reqId,
      channelId,
      page: effectivePage,
      pageSize,
      returned: messagesWithOcr.length,
      includeOcr,
      targetMessageId,
      messagesWithLinks: messagesWithOcr.filter((msg) => (msg.links?.length ?? 0) > 0).length,
      linkCount: messagesWithOcr.reduce((sum, msg) => sum + (msg.links?.length ?? 0), 0),
    });

    return Response.json({
      messages: messagesWithOcr,
      total,
      page: effectivePage,
      pageSize,
      totalPages: total !== null ? Math.ceil(total / pageSize) : null,
      hasMore,
      targetMessageId,
    });
  } catch (error) {
    logError("content_api", "failed", error, { reqId });
    return new Response("Failed to fetch", { status: 500 });
  }
}
