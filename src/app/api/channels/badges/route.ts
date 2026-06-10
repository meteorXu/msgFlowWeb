import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

// GET /api/channels/badges - Return per-subscription hasUnread flag + timestamps.
// Single round-trip: subscription join channel join latest-message subquery.
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const userId = session.user.id;

  try {
    const badges = await cachedJson(`api:channels:badges:v1:${userId}`, 5, async () => {
      const rows = await prisma.$queryRaw<
        {
          channelId: string;
          channelName: string;
          channelIcon: string | null;
          lastReadAt: Date | null;
          latestMessageAt: Date | null;
          isStarred: boolean;
        }[]
      >`
        SELECT
          s."channelId",
          c.name AS "channelName",
          c.icon AS "channelIcon",
          s."lastReadAt",
          latest."createdAt" AS "latestMessageAt",
          (cs."userId" IS NOT NULL) AS "isStarred"
        FROM "Subscription" s
        JOIN "Channel" c ON c.id = s."channelId"
        LEFT JOIN LATERAL (
          SELECT m."createdAt"
          FROM "Message" m
          WHERE m."channelId" = s."channelId"
          ORDER BY m."createdAt" DESC
          LIMIT 1
        ) latest ON true
        LEFT JOIN "ChannelStar" cs
          ON cs."userId" = s."userId" AND cs."channelId" = s."channelId"
        WHERE s."userId" = ${userId}
          AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
          AND c."isActive" = true
          AND c."isListed" = true
          AND c.category IS DISTINCT FROM 'research'
      `;

      return rows.map((r) => {
        const hasUnread =
          !!r.latestMessageAt && (!r.lastReadAt || r.latestMessageAt > r.lastReadAt);
        return {
          channelId: r.channelId,
          channelName: r.channelName,
          channelIcon: r.channelIcon,
          hasUnread,
          isStarred: r.isStarred,
          lastMessageAt: r.latestMessageAt?.toISOString() ?? null,
          lastReadAt: r.lastReadAt?.toISOString() ?? null,
        };
      });
    });

    return NextResponse.json({ badges });
  } catch (error) {
    console.error("Badges API error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
