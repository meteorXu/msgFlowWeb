import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";
import { enqueueSignalClassificationTasks } from "@/lib/signal-ledger-catchup";
import { stripFeishuPlaceholder } from "@/lib/text-normalize";

const TERMINAL_STATUSES = new Set([
  "failed",
  "resource_deleted",
  "resource_permission_failed",
]);

/**
 * 孤儿 OCR 图对账接口(供 worker 日切子任务调用)。
 *
 * 背景:OCR 的"待办"存在两套非原子账本——DB 的 MessageImage.ocrStatus='pending'
 * 与 worker 本地的 ocr_retry_outbox_<channelUuid>.json。worker 只遍历本地 outbox 驱动
 * OCR,不扫 DB。当图从 outbox 消失(僵尸丢弃 / 进程被杀)但 DB 仍 pending 时,就成了
 * 永不重试的孤儿。日切对账由 worker 调本接口取孤儿清单,补回 outbox;过期(下不动)的
 * 由 worker 回调本接口标 failed。详见 worker 端 reconcile_ocr_orphans()。
 *
 * GET  -> 列出所有 ocrStatus='pending' 且 ocrText 为空的图(worker 本地按时间窗决定补/弃)
 * POST -> 把指定 imageKeys(仍 pending+空)置为 'failed'(对账判定已过期、救不回的图)
 */

export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const limitParam = Number(req.nextUrl.searchParams.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 20000) : 5000;

  const orphans = await prisma.$queryRaw<
    {
      imageKey: string;
      feishuMsgId: string;
      channelId: string;
      channelName: string;
      content: string;
      createdAt: string;
    }[]
  >`
    SELECT
      mi."imageKey" AS "imageKey",
      m."feishuMsgId" AS "feishuMsgId",
      c.id AS "channelId",
      c.name AS "channelName",
      COALESCE(m.content, '') AS "content",
      to_char(m."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "createdAt"
    FROM "MessageImage" mi
    JOIN "Message" m ON m.id = mi."messageId"
    JOIN "Channel" c ON c.id = m."channelId"
    WHERE mi."ocrStatus" = 'pending'
      AND COALESCE(mi."ocrText", '') = ''
    ORDER BY m."createdAt" DESC
    LIMIT ${limit}
  `;

  return NextResponse.json({ orphans });
}

export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as {
    imageKeys?: unknown;
    status?: unknown;
    entries?: unknown;
  } | null;
  const defaultStatus = typeof body?.status === "string" && TERMINAL_STATUSES.has(body.status)
    ? body.status
    : "failed";
  const imageKeys = Array.isArray(body?.imageKeys)
    ? [...new Set(body.imageKeys.filter((k): k is string => typeof k === "string").map((k) => k.trim()).filter(Boolean))]
    : [];
  const entriesByPair = new Map<string, { feishuMsgId: string; imageKey: string; status: string }>();
  if (Array.isArray(body?.entries)) {
    for (const candidate of body.entries) {
      if (!candidate || typeof candidate !== "object") continue;
      const entry = candidate as Record<string, unknown>;
      const feishuMsgId = typeof entry.feishuMsgId === "string" ? entry.feishuMsgId.trim() : "";
      const imageKey = typeof entry.imageKey === "string" ? entry.imageKey.trim() : "";
      const requestedStatus = typeof entry.status === "string" ? entry.status : defaultStatus;
      if (!feishuMsgId || !imageKey || !TERMINAL_STATUSES.has(requestedStatus)) continue;
      entriesByPair.set(`${feishuMsgId}\n${imageKey}`, { feishuMsgId, imageKey, status: requestedStatus });
    }
  }

  if (!imageKeys.length && !entriesByPair.size) {
    return NextResponse.json({ updated: 0 });
  }

  // Only close pending images with no OCR text; successful OCR is never downgraded.
  const updated = await prisma.$transaction(async (tx) => {
    const messageIds = new Set<string>();
    let updatedCount = 0;

    if (imageKeys.length) {
      const where = { imageKey: { in: imageKeys } };
      const rows = await tx.messageImage.findMany({
        where,
        select: { messageId: true, ocrStatus: true, ocrText: true },
      });
      for (const row of rows) {
        if (row.ocrStatus !== "success" && !String(row.ocrText ?? "").trim()) messageIds.add(row.messageId);
      }
      const images = await tx.messageImage.updateMany({
        where: {
          ...where,
          ocrStatus: "pending",
          OR: [{ ocrText: null }, { ocrText: "" }],
        },
        data: { ocrStatus: defaultStatus },
      });
      updatedCount += images.count;
    }

    const entries = [...entriesByPair.values()];
    if (entries.length) {
      // 「资源已删」是**图本身**的属性，不是某条消息的属性：
      // 同一个 imageKey 被多少条消息引用都无所谓，资源没了就是没了。
      // 2026-11-30 实测有一个 imageKey 被 11.7 万条消息引用，只同步了其中
      // 一条 → 另外 11.7 万行一直 pending，把 pending 统计彻底带偏，
      // 孤儿对账每轮都把它们重新排队。
      // 「无权限」是按会话判定的，不能跨消息传播 —— 那个仍按 (消息, 图) 精确同步。
      const deletedImageKeys = [
        ...new Set(
          entries
            .filter((entry) => entry.status === "resource_deleted")
            .map((entry) => entry.imageKey),
        ),
      ];
      if (deletedImageKeys.length) {
        const gone = await tx.messageImage.updateMany({
          where: {
            imageKey: { in: deletedImageKeys },
            ocrStatus: "pending",
            OR: [{ ocrText: null }, { ocrText: "" }],
          },
          data: { ocrStatus: "resource_deleted" },
        });
        updatedCount += gone.count;
      }

      const scopedEntries = entries.filter((entry) => entry.status !== "resource_deleted");
      const pairs = scopedEntries.map((entry) => ({
        imageKey: entry.imageKey,
        message: { is: { feishuMsgId: entry.feishuMsgId } },
      }));
      const rows = pairs.length
        ? await tx.messageImage.findMany({
            where: { OR: pairs },
            select: { messageId: true, ocrStatus: true, ocrText: true },
          })
        : [];
      for (const row of rows) {
        if (row.ocrStatus !== "success" && !String(row.ocrText ?? "").trim()) messageIds.add(row.messageId);
      }

      for (const status of new Set(scopedEntries.map((entry) => entry.status))) {
        const statusPairs = scopedEntries
          .filter((entry) => entry.status === status)
          .map((entry) => ({
            imageKey: entry.imageKey,
            message: { is: { feishuMsgId: entry.feishuMsgId } },
          }));
        const images = await tx.messageImage.updateMany({
          where: {
            AND: [
              { OR: statusPairs },
              { ocrStatus: "pending" },
              { OR: [{ ocrText: null }, { ocrText: "" }] },
            ],
          },
          data: { ocrStatus: status },
        });
        updatedCount += images.count;
      }
    }

    // Reconcile can address thousands of messages. Fetch and update in bounded
    // chunks so the transaction never performs one round trip per message.
    const ids = [...messageIds];
    const changedMessages: Array<{
      id: string;
      channelId: string;
      signalContextVersion: number;
    }> = [];
    for (let offset = 0; offset < ids.length; offset += 500) {
      const chunk = ids.slice(offset, offset + 500);
      const messages = await tx.message.findMany({
        where: { id: { in: chunk } },
        select: {
          id: true,
          content: true,
          channelId: true,
          channel: { select: { signalContextVersion: true } },
        },
      });
      const byId = new Map(messages.map((message) => [message.id, message]));
      const changed = messages
        .map((message) => ({
          id: message.id,
          previousContent: message.content,
          content: stripFeishuPlaceholder(message.content),
        }))
        .filter((message) => message.content !== message.previousContent);
      if (changed.length === 0) continue;
      const values = Prisma.join(
        changed.map((message) => Prisma.sql`(
          ${message.id}::text,
          ${message.previousContent}::text,
          ${message.content}::text
        )`),
      );
      await tx.$executeRaw(Prisma.sql`
        UPDATE "Message" AS message
        SET content = replacement.content
        FROM (VALUES ${values}) AS replacement(id, "previousContent", content)
        WHERE message.id = replacement.id
          AND message.content = replacement."previousContent"
      `);
      changedMessages.push(...changed.map((message) => ({
        id: message.id,
        channelId: byId.get(message.id)?.channelId ?? "",
        signalContextVersion: byId.get(message.id)?.channel.signalContextVersion ?? 0,
      })));
    }
    await enqueueSignalClassificationTasks(
      tx,
      changedMessages
        .filter((message) => message.channelId && message.signalContextVersion > 0)
        .map((message) => ({
          sourceTable: "Message" as const,
          sourceId: message.id,
          channelId: message.channelId,
          signalContextVersion: message.signalContextVersion,
          reason: "ocr_orphan_cleanup",
        })),
    );
    return updatedCount;
  });

  return NextResponse.json({ updated });
}
