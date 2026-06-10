import { NextResponse } from "next/server";
import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";

export const revalidate = 30; // public channel list — serve from ISR for 30s

// GET /api/channels - Public list of active non-research channels with subscriber + latest message.
// Single round-trip with correlated subqueries.
export async function GET() {
  try {
    const result = await cachedJson("api:channels:v1", 45, async () => {
      const rows = await prisma.$queryRaw<
        {
          id: string;
          name: string;
          description: string | null;
          icon: string | null;
          monthlyCost: number;
          weight: number;
          isActive: boolean;
          isListed: boolean;
          subscriberCount: bigint;
          latestMessageAt: Date | null;
        }[]
      >`
        SELECT
          c.id,
          c.name,
          c.description,
          c.icon,
          c."monthlyCost",
          c.weight,
          c."isActive",
          c."isListed",
          COALESCE(subs."subscriberCount", 0)::bigint AS "subscriberCount",
          latest."latestMessageAt"
        FROM "Channel" c
        LEFT JOIN (
          SELECT "channelId", COUNT(*) AS "subscriberCount"
          FROM "Subscription"
          WHERE "expiresAt" IS NULL OR "expiresAt" > NOW()
          GROUP BY "channelId"
        ) subs ON subs."channelId" = c.id
        LEFT JOIN LATERAL (
          SELECT m."createdAt" AS "latestMessageAt"
          FROM "Message" m
          WHERE m."channelId" = c.id
          ORDER BY m."createdAt" DESC
          LIMIT 1
        ) latest ON true
        WHERE c."isActive" = true AND c."isListed" = true
          AND c.category IS DISTINCT FROM 'research'
        ORDER BY c.weight DESC, c."createdAt" ASC
      `;

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description,
        icon: r.icon,
        monthlyCost: r.monthlyCost,
        weight: r.weight,
        isActive: r.isActive,
        isListed: r.isListed,
        subscriberCount: Number(r.subscriberCount),
        latestMessageAt: r.latestMessageAt?.toISOString() ?? null,
      }));
    });

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
      },
    });
  } catch (error) {
    console.error("Failed to fetch channels:", error);
    return NextResponse.json(
      { error: "Failed to fetch channels" },
      { status: 500 }
    );
  }
}
