import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";

export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const { channelId, messages } = await req.json() as { channelId?: string; messages?: IngestMessage[] };

    if (!channelId || !messages || !Array.isArray(messages)) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const parsedMessages = messages
      .filter((msg) => Boolean(msg.feishuMsgId && msg.content))
      .map((msg) => {
        const imageEntries = parseImageEntries(msg.images);
        const imageKeys = imageEntries.map((entry) => entry.imageKey);
        return {
          feishuMsgId: msg.feishuMsgId as string,
          content: msg.content as string,
          createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
          images: imageKeys.length > 0 ? JSON.stringify(imageKeys) : null,
          imageEntries,
        };
      });

    const uniqueMessages = Array.from(
      new Map(parsedMessages.map((msg) => [msg.feishuMsgId, msg])).values(),
    );

    const newCount = uniqueMessages.length === 0 ? 0 : await prisma.$transaction(async (tx) => {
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
        select: { id: true, feishuMsgId: true },
      });
      const idByFeishuMsgId = new Map(rows.map((row) => [row.feishuMsgId, row.id]));
      const imageRows = uniqueMessages.flatMap((msg) => {
        const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
        if (!messageId) return [];
        return msg.imageEntries.map((entry) => ({
          messageId,
          imageKey: entry.imageKey,
          ocrText: entry.ocrText || null,
          ocrStatus: entry.ocrStatus,
        }));
      });

      if (imageRows.length > 0) {
        await tx.messageImage.createMany({
          data: imageRows,
          skipDuplicates: true,
        });
      }

      return created.count;
    });
    const skipCount = messages.length - newCount;

    return NextResponse.json({
      success: true,
      newCount,
      skipCount,
      total: messages.length,
    });
  } catch (error) {
    console.error("Ingest error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

type ImageEntry = { imageKey: string; ocrText: string; ocrStatus: "success" | "failed" | "pending" };

interface IngestMessage {
  feishuMsgId?: string;
  content?: string;
  images?: string | string[];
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
