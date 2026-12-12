import assert from "node:assert/strict";
import test from "node:test";
import { applySuccessfulOcrToImage } from "@/lib/ocr-ledger-propagation";

test("successful OCR upgrades unresolved rows, merges text, and queues only changed messages", async () => {
  const imageUpdates: unknown[] = [];
  const rawQueries: unknown[] = [];
  const db = {
    messageImage: {
      updateMany: async (args: unknown) => {
        imageUpdates.push(args);
        return { count: imageUpdates.length === 1 ? 2 : 1 };
      },
      findMany: async () => [
        {
          messageId: "msg-1",
          ocrText: "图片文字",
          message: {
            id: "msg-1",
            content: "正文\n图片",
            channelId: "ch-1",
            channel: { signalContextVersion: 7 },
          },
        },
        {
          messageId: "msg-2",
          ocrText: "图片文字",
          message: {
            id: "msg-2",
            content: "已经包含图片文字",
            channelId: "ch-1",
            channel: { signalContextVersion: 7 },
          },
        },
      ],
    },
    $executeRaw: async (query: unknown) => {
      rawQueries.push(query);
      return 1;
    },
  } as never;

  // Keep this as an injected dependency instead of reaching into Prisma. The
  // helper imports the queue function directly, so use a tiny module mock by
  // observing its SQL through the fake db.
  const result = await applySuccessfulOcrToImage(db, {
    rootImageKey: "img-root",
    ocrText: "图片文字",
    reason: "test",
  });

  assert.equal(imageUpdates.length, 2);
  assert.match(JSON.stringify(imageUpdates[0]), /NOT.*success/);
  assert.match(JSON.stringify(imageUpdates[1]), /OR.*null/);
  assert.equal(result.updatedImages, 3);
  assert.equal(result.updatedMessages, 1);
  assert.deepEqual(result.messageIds, ["msg-1"]);
  assert.equal(rawQueries.length, 2); // message update + task enqueue
});

test("successful OCR never rewrites a successful sibling", async () => {
  const updates: unknown[] = [];
  const db = {
    messageImage: {
      updateMany: async (args: unknown) => {
        updates.push(args);
        return { count: 0 };
      },
      findMany: async () => [],
    },
    $executeRaw: async () => 0,
  } as never;

  await applySuccessfulOcrToImage(db, {
    rootImageKey: "img-root",
    ocrText: "new",
  });
  assert.match(JSON.stringify(updates[0]), /NOT.*success/);
  assert.equal((updates[1] as { data: { ocrText: string } }).data.ocrText, "new");
});
