import { Prisma, type PrismaClient } from "@prisma/client";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { enqueueSignalClassificationTasks } from "@/lib/signal-ledger-catchup";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MESSAGE_BATCH_SIZE = 500;

export interface OcrPropagationResult {
  updatedImages: number;
  updatedMessages: number;
  enqueuedClassifications: number;
  messageIds: string[];
}

/**
 * Apply one successful OCR result to every MessageImage that references the
 * root image. Only non-successful rows are updated, so a retry can never
 * overwrite a successful provider result. Message content is then rebuilt
 * from all successful OCR siblings and reclassified only when it changed.
 */
export async function applySuccessfulOcrToImage(
  db: DbClient,
  options: {
    rootImageKey: string;
    ocrText: string;
    reason?: string;
  },
): Promise<OcrPropagationResult> {
  const ocrText = options.ocrText.trim();
  if (!ocrText) throw new Error("successful OCR text is empty");

  const updated = await db.messageImage.updateMany({
    where: {
      imageKey: options.rootImageKey,
      // A resource that is gone at the source stays gone: the text that
      // arrives later is a stale copy of a picture that was deleted, and one
      // picture is carried by 178469 messages.
      NOT: { ocrStatus: { in: ["success", "resource_deleted"] } },
    },
    data: {
      ocrStatus: "success",
      ocrText,
    },
  });
  const filledBlankSuccess = await db.messageImage.updateMany({
    where: {
      imageKey: options.rootImageKey,
      ocrStatus: "success",
      OR: [{ ocrText: null }, { ocrText: "" }],
    },
    data: { ocrText },
  });

  const rows = await db.messageImage.findMany({
    where: {
      imageKey: options.rootImageKey,
      ocrStatus: "success",
      ocrText: { not: null },
    },
    select: {
      messageId: true,
      ocrText: true,
      message: {
        select: {
          id: true,
          content: true,
          channelId: true,
          channel: { select: { signalContextVersion: true } },
        },
      },
    },
    orderBy: [{ messageId: "asc" }, { createdAt: "asc" }],
  });

  const byMessage = new Map<string, {
    channelId: string;
    signalContextVersion: number;
    previousContent: string;
    content: string;
    ocrTexts: string[];
  }>();
  for (const row of rows) {
    const message = row.message;
    const existing = byMessage.get(message.id) ?? {
      channelId: message.channelId,
      signalContextVersion: message.channel.signalContextVersion,
      previousContent: message.content,
      content: message.content,
      ocrTexts: [],
    };
    if (row.ocrText) existing.ocrTexts.push(row.ocrText);
    byMessage.set(message.id, existing);
  }

  const changed = [...byMessage.entries()]
    .map(([id, value]) => ({
      id,
      ...value,
      content: appendUniqueOcrText(value.previousContent, value.ocrTexts),
    }))
    .filter((message) => message.content !== message.previousContent);

  let updatedMessages = 0;
  for (let offset = 0; offset < changed.length; offset += MESSAGE_BATCH_SIZE) {
    const chunk = changed.slice(offset, offset + MESSAGE_BATCH_SIZE);
    const values = Prisma.join(
      chunk.map((message) => Prisma.sql`(
        ${message.id}::text,
        ${message.previousContent}::text,
        ${message.content}::text
      )`),
    );
    updatedMessages += await db.$executeRaw(Prisma.sql`
      UPDATE "Message" AS message
      SET content = replacement.content
      FROM (VALUES ${values}) AS replacement(id, "previousContent", content)
      WHERE message.id = replacement.id
        AND message.content = replacement."previousContent"
    `);
  }

  const enqueuedClassifications = await enqueueSignalClassificationTasks(
    db,
    changed.map((message) => ({
      sourceTable: "Message" as const,
      sourceId: message.id,
      channelId: message.channelId,
      signalContextVersion: message.signalContextVersion,
      reason: options.reason ?? "ocr_success",
    })),
  );

  return {
    updatedImages: updated.count + filledBlankSuccess.count,
    updatedMessages,
    enqueuedClassifications,
    messageIds: changed.map((message) => message.id),
  };
}
