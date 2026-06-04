import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export const revalidate = 30; // 同 /api/channels,30s ISR

// GET /api/channels/research - 列出 category="research" 的频道(智库专栏)。
// 数据形态与 /api/channels 一致,只是多了一个 category 过滤。
export async function GET() {
  try {
    const rows = await prisma.$queryRaw<
      {
        id: string;
        name: string;
        description: string | null;
        icon: string | null;
        monthlyCost: number;
        weight: number;
        isActive: boolean;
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
        (SELECT COUNT(*) FROM "Subscription" s WHERE s."channelId" = c.id) AS "subscriberCount",
        (SELECT MAX(m."createdAt") FROM "Message" m WHERE m."channelId" = c.id) AS "latestMessageAt"
      FROM "Channel" c
      WHERE c."isActive" = true AND c."category" = 'research'
      ORDER BY c.weight DESC, c."createdAt" ASC
    `;

    const result = rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      icon: r.icon,
      monthlyCost: r.monthlyCost,
      weight: r.weight,
      isActive: r.isActive,
      subscriberCount: Number(r.subscriberCount),
      latestMessageAt: r.latestMessageAt?.toISOString() ?? null,
    }));

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=120",
      },
    });
  } catch (error) {
    console.error("Failed to fetch research channels:", error);
    return NextResponse.json(
      { error: "Failed to fetch research channels" },
      { status: 500 }
    );
  }
}
