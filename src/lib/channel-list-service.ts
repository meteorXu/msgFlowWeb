import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";
import { getSubscriptionMembership } from "@/lib/subscription-display";

export const CHANNEL_LIST_CACHE_KEY = "api:channels:v1";
export const CHANNEL_BADGES_CACHE_TTL_SECONDS = 5;
export const CHANNEL_LIST_CACHE_TTL_SECONDS = 45;

export interface ChannelListRow {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  weight: number;
  isActive: boolean;
  isListed: boolean;
  latestMessageAt: Date | null;
  investmentStyle: string | null;
}

export interface ChannelBadgeRow {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  investmentStyle: string | null;
  lastReadAt: Date | null;
  latestMessageAt: Date | null;
  isStarred: boolean;
}

export interface SubscribedChannelRow {
  channelId: string;
  subscribedAt: Date;
  expiresAt: Date | null;
}

export function channelBadgesCacheKey(userId: string): string {
  return `api:channels:badges:v1:${userId}`;
}

export function mapPublicChannel(row: ChannelListRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    monthlyCost: row.monthlyCost,
    weight: row.weight,
    isActive: row.isActive,
    isListed: row.isListed,
    latestMessageAt: row.latestMessageAt?.toISOString() ?? null,
    investmentStyle: row.investmentStyle,
  };
}

export function mapChannelBadge(row: ChannelBadgeRow) {
  const hasUnread = Boolean(
    row.latestMessageAt && (!row.lastReadAt || row.latestMessageAt > row.lastReadAt),
  );
  return {
    channelId: row.channelId,
    channelName: row.channelName,
    channelIcon: row.channelIcon,
    investmentStyle: row.investmentStyle,
    hasUnread,
    isStarred: row.isStarred,
    lastMessageAt: row.latestMessageAt?.toISOString() ?? null,
    lastReadAt: row.lastReadAt?.toISOString() ?? null,
  };
}

export function mapSubscribedChannel(row: SubscribedChannelRow) {
  return {
    channelId: row.channelId,
    subscribedAt: row.subscribedAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    ...getSubscriptionMembership(row.subscribedAt, row.expiresAt),
  };
}

export async function loadPublicChannels() {
  return cachedJson(CHANNEL_LIST_CACHE_KEY, CHANNEL_LIST_CACHE_TTL_SECONDS, async () => {
    const rows = await prisma.$queryRaw<ChannelListRow[]>`
      SELECT
        c.id,
        c.name,
        c.description,
        c.icon,
        c."monthlyCost",
        c.weight,
        c."isActive",
        c."isListed",
        c."investmentStyle",
        latest."latestMessageAt"
      FROM "Channel" c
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

    return rows.map(mapPublicChannel);
  });
}

export async function loadChannelBadges(userId: string) {
  return cachedJson(channelBadgesCacheKey(userId), CHANNEL_BADGES_CACHE_TTL_SECONDS, async () => {
    const rows = await prisma.$queryRaw<ChannelBadgeRow[]>`
      SELECT
        s."channelId",
        c.name AS "channelName",
        c.icon AS "channelIcon",
        c."investmentStyle",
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

    return rows.map(mapChannelBadge);
  });
}

export async function loadSubscribedChannels(userId: string) {
  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [
        { expiresAt: null },
        { expiresAt: { gt: new Date() } },
      ],
      channel: {
        isActive: true,
        isListed: true,
        OR: [{ category: null }, { category: { not: "research" } }],
      },
    },
    select: { channelId: true, subscribedAt: true, expiresAt: true },
  });

  return subscriptions.map(mapSubscribedChannel);
}
