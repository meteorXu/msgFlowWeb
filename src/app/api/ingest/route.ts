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

    let newCount = 0;
    let skipCount = 0;

    for (const msg of messages) {
      if (!msg.feishuMsgId || !msg.content) {
        skipCount++;
        continue;
      }

      // msg.images is a JSON string from msgflowtrading. Two producer shapes
      // are accepted:
      //   - "[<key>...]"  legacy / bare keys
      //   - "[{imageKey, ocrText, ocrStatus}...]"  current
      // The OCR fields let us populate MessageImage directly with the text
      // the crawler already extracted, so /content and /feed can render
      // imagesList without a re-OCR pass on msgflowweb's side.
      const imageEntries: ImageEntry[] = [];
      if (typeof msg.images === "string" && msg.images.length > 0) {
        try {
          const parsed = JSON.parse(msg.images);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === "string" && item) {
                imageEntries.push({ imageKey: item, ocrText: "", ocrStatus: "pending" });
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
          // malformed JSON — fall through with empty images
        }
      } else if (Array.isArray(msg.images)) {
        for (const k of msg.images) {
          if (typeof k === "string" && k) imageEntries.push({ imageKey: k, ocrText: "", ocrStatus: "pending" });
        }
      }

      const imageKeys = imageEntries.map((e) => e.imageKey);

      try {
        const created = await prisma.message.create({
          data: {
            channelId,
            feishuMsgId: msg.feishuMsgId,
            content: msg.content,
            images: imageKeys.length > 0 ? JSON.stringify(imageKeys) : null,
            createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
          },
        });

        // Per-image rows: imageKey (unique) + OCR text + status from producer.
        if (imageEntries.length > 0) {
          await prisma.messageImage.createMany({
            data: imageEntries.map((e) => ({
              messageId: created.id,
              imageKey: e.imageKey,
              ocrText: e.ocrText || null,
              ocrStatus: e.ocrStatus,
            })),
            skipDuplicates: true,
          });
        }

        newCount++;
      } catch (e: unknown) {
        if (!isPrismaDuplicateError(e)) {
          console.error("Insert error:", e instanceof Error ? e.message : e);
        }
        skipCount++;
      }
    }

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

function isPrismaDuplicateError(value: unknown): value is { code: "P2002" } {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    (value as { code?: unknown }).code === "P2002"
  );
}
