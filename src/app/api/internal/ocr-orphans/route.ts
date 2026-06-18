import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";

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
      COALESCE(m.content, '[图片]') AS "content",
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

  const body = (await req.json().catch(() => null)) as { imageKeys?: unknown } | null;
  const imageKeys = Array.isArray(body?.imageKeys)
    ? body.imageKeys.filter((k): k is string => typeof k === "string" && k.length > 0)
    : [];

  if (!imageKeys.length) {
    return NextResponse.json({ updated: 0 });
  }

  // 仅对仍 pending+空 的图收口为 failed,绝不覆盖已 success 的结果。
  const updated = await prisma.$executeRaw`
    UPDATE "MessageImage"
    SET "ocrStatus" = 'failed'
    WHERE "imageKey" = ANY(${imageKeys})
      AND "ocrStatus" = 'pending'
      AND COALESCE("ocrText", '') = ''
  `;

  return NextResponse.json({ updated });
}
