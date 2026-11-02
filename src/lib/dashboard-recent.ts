import { cachedJson } from "@/lib/cache";
import { prisma } from "@/lib/db";

export const DASHBOARD_RECENT_DEFAULT_LIMIT = 5;
export const DASHBOARD_RECENT_MAX_LIMIT = 20;

export interface DashboardRecentRow {
  id: string;
  content: string;
  createdAt: Date;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  imageKey: string | null;
  ocrText: string | null;
}

export function normalizeDashboardRecentLimit(value: string | null): number {
  const requested = Number(value ?? DASHBOARD_RECENT_DEFAULT_LIMIT);
  if (!Number.isFinite(requested)) return DASHBOARD_RECENT_DEFAULT_LIMIT;
  return Math.max(1, Math.min(DASHBOARD_RECENT_MAX_LIMIT, requested));
}

export function mapDashboardRecentMessage(row: DashboardRecentRow) {
  return {
    id: row.id,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    channelId: row.channelId,
    channel: {
      id: row.channelId,
      name: row.channelName,
      icon: row.channelIcon,
    },
    firstImage: row.imageKey
      ? { imageKey: row.imageKey, ocrText: row.ocrText }
      : null,
  };
}

export async function loadDashboardRecentMessages(userId: string, limit: number) {
  return cachedJson(`api:dashboard:recent:v1:${userId}:${limit}`, 10, async () => {
    const rows = await prisma.$queryRaw<DashboardRecentRow[]>`
      WITH subscribed AS (
        SELECT s."channelId"
        FROM "Subscription" s
        JOIN "Channel" c ON c.id = s."channelId"
        WHERE s."userId" = ${userId}
          AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
          AND c."isActive" = true
          AND c."isListed" = true
          -- 与 zhibojian 侧栏同一口径：排除智库(research)与 7×24(news)
          AND c.category IS NULL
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

    return rows.map(mapDashboardRecentMessage);
  });
}
