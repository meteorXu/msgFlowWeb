import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "@/lib/db";

// An image key is not unique: a picture that is forwarded from channel to
// channel has one MessageImage row per message. The lookup "does this key
// already have an OCR text" used to read every one of those rows into the
// application - 177788 rows for the key that 176438 messages carry - which
// took minutes and filled the memory until the kernel killed the container.
test("the image lookup returns one row per key, not one row per message", async () => {
  const channel = await prisma.channel.create({
    data: {
      name: `image-lookup-probe-${Date.now()}`,
      feishuChatIds: JSON.stringify([{ chat_id: "image_lookup_probe", chat_group_name: "probe" }]),
      monthlyCost: 0,
    },
  });
  const imageKey = `img_probe_${Date.now()}`;
  const messageIds: string[] = [];
  try {
    for (let index = 0; index < 60; index += 1) {
      const message = await prisma.message.create({
        data: {
          channelId: channel.id,
          feishuMsgId: `probe-${channel.id}-${index}-${Date.now()}`,
          content: "probe",
          createdAt: new Date(),
        },
      });
      messageIds.push(message.id);
      await prisma.messageImage.create({
        data: { messageId: message.id, imageKey, ocrStatus: "failed", ocrText: null },
      });
    }
    // one row carries the text
    await prisma.messageImage.update({
      where: { messageId_imageKey: { messageId: messageIds[0]!, imageKey } },
      data: { ocrStatus: "success", ocrText: "the ocr text of the picture" },
    });

    const started = Date.now();
    const rows = await prisma.$queryRaw<Array<{ imageKey: string; ocrText: string | null }>>`
      SELECT keys.key AS "imageKey", found."ocrText"
      FROM unnest(${[imageKey]}::text[]) AS keys(key)
      LEFT JOIN LATERAL (
        SELECT image."ocrText"
        FROM "MessageImage" AS image
        WHERE image."imageKey" = keys.key
          AND image."ocrStatus" = 'success'
          AND image."ocrText" IS NOT NULL
        LIMIT 1
      ) AS found ON true
    `;
    const elapsed = Date.now() - started;

    assert.equal(rows.length, 1, "the lookup returned more than one row per key");
    assert.equal(rows[0]?.imageKey, imageKey);
    assert.equal(rows[0]?.ocrText, "the ocr text of the picture");
    assert.ok(elapsed < 2000, `the lookup took ${elapsed}ms`);
  } finally {
    await prisma.messageImage.deleteMany({ where: { imageKey } });
    await prisma.message.deleteMany({ where: { id: { in: messageIds } } });
    await prisma.channel.deleteMany({ where: { id: channel.id } });
  }
});
