import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const disableZeroSubscriberOcr = req.nextUrl.searchParams.get("disableZeroSubscriberOcr") === "1";

  if (disableZeroSubscriberOcr) {
    await prisma.$executeRaw`
      UPDATE "Channel" c
      SET "ocrEnabled" = false,
          "updatedAt" = NOW()
      WHERE c."isActive" = true
        AND c."ocrEnabled" = true
        AND NOT EXISTS (
          SELECT 1
          FROM "Subscription" s
          WHERE s."channelId" = c.id
            AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
        )
    `;
  }

  const channels = await prisma.$queryRaw<
    {
      id: string;
      name: string;
      feishuChatIds: string;
      initTime: string | null;
      isActive: boolean;
      isListed: boolean;
      ocrEnabled: boolean;
      category: string | null;
      subscriberCount: bigint;
    }[]
  >`
    SELECT
      c.id,
      c.name,
      c."feishuChatIds",
      c."initTime",
      c."isActive",
      c."isListed",
      c."ocrEnabled",
      c.category,
      COALESCE(subs."subscriberCount", 0)::bigint AS "subscriberCount"
    FROM "Channel" c
    LEFT JOIN (
      SELECT "channelId", COUNT(*) AS "subscriberCount"
      FROM "Subscription"
      WHERE "expiresAt" IS NULL OR "expiresAt" > NOW()
      GROUP BY "channelId"
    ) subs ON subs."channelId" = c.id
    WHERE c."isActive" = true
    ORDER BY c.weight DESC, c."createdAt" ASC
  `;

  return NextResponse.json({
    channels: channels.map((channel) => ({
      ...channel,
      subscriberCount: Number(channel.subscriberCount),
    })),
  });
}
