/**
 * research-channels.ts - 智库频道( category="research" )查询助手。
 *
 * 同时被 /api/channels/research 和 /(main)/research 直接调用,
 * 避免 server component 通过 HTTP 调自己的 API 那种别扭做法。
 */

import { prisma } from "@/lib/db";

export interface ResearchChannel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  weight: number;
  isActive: boolean;
  subscriberCount: number;
  latestMessageAt: string | null;
}

export async function listResearchChannels(): Promise<ResearchChannel[]> {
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
    WHERE c."isActive" = true AND c."isListed" = true AND c."category" = 'research'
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
    subscriberCount: Number(r.subscriberCount),
    latestMessageAt: r.latestMessageAt?.toISOString() ?? null,
  }));
}
