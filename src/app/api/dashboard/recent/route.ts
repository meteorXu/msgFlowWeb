import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

const LIMIT = 5;

// GET /api/dashboard/recent
// Returns the most recent N messages from the user's subscribed channels.
// Used by /dashboard "最近消息" — pulled client-side via SWR.
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  // Read ?limit= and clamp.
  const requested = Number(req.nextUrl.searchParams.get("limit") ?? LIMIT);
  const limit = Math.max(1, Math.min(20, requested));

  const messages = await cachedJson(`api:dashboard:recent:v1:${userId}:${limit}`, 10, async () => {
    const rows = await prisma.$queryRaw<
      {
        id: string;
        content: string;
        createdAt: Date;
        channelId: string;
        channelName: string;
        channelIcon: string | null;
        imageKey: string | null;
        ocrText: string | null;
      }[]
    >`
      WITH subscribed AS (
        SELECT s."channelId"
        FROM "Subscription" s
        JOIN "Channel" c ON c.id = s."channelId"
        WHERE s."userId" = ${userId}
          AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
          AND c."isActive" = true
          AND c."isListed" = true
      ),
      candidates AS (
        SELECT
          m.id,
          m.content,
          m."createdAt",
          m."channelId"
        FROM subscribed s
        JOIN LATERAL (
          SELECT id, content, "createdAt", "channelId"
          FROM "Message"
          WHERE "channelId" = s."channelId"
          ORDER BY "createdAt" DESC
          LIMIT ${limit}
        ) m ON true
      )
      SELECT
        m.id,
        m.content,
        m."createdAt",
        m."channelId",
        c.name AS "channelName",
        c.icon AS "channelIcon",
        img."imageKey",
        img."ocrText"
      FROM candidates m
      JOIN "Channel" c ON c.id = m."channelId"
      LEFT JOIN LATERAL (
        SELECT "imageKey", "ocrText"
        FROM "MessageImage"
        WHERE "messageId" = m.id
        ORDER BY "createdAt" ASC
        LIMIT 1
      ) img ON true
      ORDER BY m."createdAt" DESC
      LIMIT ${limit}
    `;

    return rows.map((m) => ({
      id: m.id,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
      channelId: m.channelId,
      channel: {
        id: m.channelId,
        name: m.channelName,
        icon: m.channelIcon,
      },
      firstImage: m.imageKey
        ? { imageKey: m.imageKey, ocrText: m.ocrText }
        : null,
    }));
  });

  return NextResponse.json({ messages });
}
