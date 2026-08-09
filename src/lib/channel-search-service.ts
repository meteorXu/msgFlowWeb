import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { appendUniqueOcrText, normalizeHtmlWhitespace } from "@/lib/text-normalize";
import type { ChannelSearchPage } from "@/lib/channel-feed-types";

const DEFAULT_SEARCH_LIMIT = 12;
const MAX_SEARCH_LIMIT = 20;

type ChannelSearchRow = {
  messageId: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  createdAt: Date;
  content: string;
  ocrText: string | null;
  score: number;
};

type ChannelSearchCursorPayload = {
  createdAt: string;
  messageId: string;
};

export function normalizeChannelSearchQuery(raw: string | null | undefined): string {
  return normalizeHtmlWhitespace(raw ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export function normalizeChannelSearchLimit(raw: string | null | undefined): number {
  const parsed = Number(raw ?? DEFAULT_SEARCH_LIMIT);
  if (!Number.isFinite(parsed)) return DEFAULT_SEARCH_LIMIT;
  return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(parsed)));
}

function encodeChannelSearchCursor(row: ChannelSearchRow): string {
  const payload: ChannelSearchCursorPayload = {
    createdAt: row.createdAt.toISOString(),
    messageId: row.messageId,
  };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeChannelSearchCursor(raw: string | null | undefined): ChannelSearchCursorPayload | null {
  const value = (raw ?? "").trim();
  if (!value) return null;

  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as Partial<ChannelSearchCursorPayload>;
    if (typeof parsed.createdAt !== "string" || typeof parsed.messageId !== "string") return null;
    if (!parsed.createdAt.trim() || !parsed.messageId.trim()) return null;
    return {
      createdAt: parsed.createdAt,
      messageId: parsed.messageId,
    };
  } catch {
    return null;
  }
}

export function buildSearchSnippet(
  text: string | null | undefined,
  query: string,
  contextRadius = 42,
): string {
  const normalizedText = normalizeHtmlWhitespace(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const normalizedQuery = normalizeChannelSearchQuery(query);

  if (!normalizedText) return "";
  if (!normalizedQuery) return normalizedText.slice(0, contextRadius * 2);

  const lowerText = normalizedText.toLowerCase();
  const lowerQuery = normalizedQuery.toLowerCase();
  const matchIndex = lowerText.indexOf(lowerQuery);

  if (matchIndex < 0) {
    return normalizedText.length <= contextRadius * 2
      ? normalizedText
      : `${normalizedText.slice(0, contextRadius * 2).trimEnd()}...`;
  }

  const start = Math.max(0, matchIndex - contextRadius);
  const end = Math.min(normalizedText.length, matchIndex + normalizedQuery.length + contextRadius);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < normalizedText.length ? "..." : "";
  return `${prefix}${normalizedText.slice(start, end).trim()}${suffix}`;
}

export async function searchChannelMessages(
  userId: string,
  query: string,
  limit = DEFAULT_SEARCH_LIMIT,
  cursor?: string | null,
): Promise<ChannelSearchPage> {
  const normalizedQuery = normalizeChannelSearchQuery(query);
  if (normalizedQuery.length < 2) return { items: [], hasMore: false, nextCursor: null };

  const normalizedLimit = normalizeChannelSearchLimit(String(limit));
  const fetchLimit = normalizedLimit + 1;
  const likeQuery = `%${normalizedQuery}%`;
  const paginationCursor = decodeChannelSearchCursor(cursor);
  const paginationWhere = paginationCursor
    ? Prisma.sql`AND (
        m."createdAt" < ${new Date(paginationCursor.createdAt)}
        OR (
          m."createdAt" = ${new Date(paginationCursor.createdAt)}
          AND m."id" < ${paginationCursor.messageId}
        )
      )`
    : Prisma.empty;

  let rows: ChannelSearchRow[];
  try {
    rows = await prisma.$queryRaw<ChannelSearchRow[]>`
      SELECT
        m.id AS "messageId",
        m."channelId" AS "channelId",
        c.name AS "channelName",
        c.icon AS "channelIcon",
        m."createdAt" AS "createdAt",
        m.content AS "content",
        COALESCE(
          string_agg(mi."ocrText", E'\n' ORDER BY mi."createdAt" ASC)
            FILTER (WHERE mi."ocrText" IS NOT NULL),
          ''
        ) AS "ocrText",
        GREATEST(
          similarity(m.content, ${normalizedQuery}),
          COALESCE(MAX(similarity(mi."ocrText", ${normalizedQuery})), 0)
        ) AS "score"
      FROM "Message" m
      JOIN "Subscription" s
        ON s."channelId" = m."channelId"
       AND s."userId" = ${userId}
       AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
      JOIN "Channel" c
        ON c.id = m."channelId"
       AND c."isActive" = true
       AND c."isListed" = true
       AND c.category IS DISTINCT FROM 'research'
      LEFT JOIN "MessageImage" mi
        ON mi."messageId" = m.id
       AND mi."ocrStatus" = 'success'
      WHERE (
        m.content ILIKE ${likeQuery}
        OR EXISTS (
          SELECT 1
          FROM "MessageImage" mix
          WHERE mix."messageId" = m.id
            AND mix."ocrStatus" = 'success'
            AND mix."ocrText" ILIKE ${likeQuery}
        )
      )
      ${paginationWhere}
      GROUP BY
        m.id,
        m."channelId",
        c.name,
        c.icon,
        m."createdAt",
        m.content
      ORDER BY m."createdAt" DESC, m."id" DESC
      LIMIT ${fetchLimit}
    `;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.toLowerCase().includes("similarity")) throw error;
    rows = await prisma.$queryRaw<ChannelSearchRow[]>`
      SELECT
        m.id AS "messageId",
        m."channelId" AS "channelId",
        c.name AS "channelName",
        c.icon AS "channelIcon",
        m."createdAt" AS "createdAt",
        m.content AS "content",
        COALESCE(
          string_agg(mi."ocrText", E'\n' ORDER BY mi."createdAt" ASC)
            FILTER (WHERE mi."ocrText" IS NOT NULL),
          ''
        ) AS "ocrText",
        0::double precision AS "score"
      FROM "Message" m
      JOIN "Subscription" s
        ON s."channelId" = m."channelId"
       AND s."userId" = ${userId}
       AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW())
      JOIN "Channel" c
        ON c.id = m."channelId"
       AND c."isActive" = true
       AND c."isListed" = true
       AND c.category IS DISTINCT FROM 'research'
      LEFT JOIN "MessageImage" mi
        ON mi."messageId" = m.id
       AND mi."ocrStatus" = 'success'
      WHERE (
        m.content ILIKE ${likeQuery}
        OR EXISTS (
          SELECT 1
          FROM "MessageImage" mix
          WHERE mix."messageId" = m.id
            AND mix."ocrStatus" = 'success'
            AND mix."ocrText" ILIKE ${likeQuery}
        )
      )
      ${paginationWhere}
      GROUP BY
        m.id,
        m."channelId",
        c.name,
        c.icon,
        m."createdAt",
        m.content
      ORDER BY m."createdAt" DESC, m."id" DESC
      LIMIT ${fetchLimit}
    `;
  }

  const hasMore = rows.length > normalizedLimit;
  const pageRows = hasMore ? rows.slice(0, normalizedLimit) : rows;
  const items = pageRows.map((row) => {
    const mergedContent = appendUniqueOcrText(row.content, [row.ocrText]);
    return {
      messageId: row.messageId,
      channelId: row.channelId,
      channelName: row.channelName,
      channelIcon: row.channelIcon,
      createdAt: row.createdAt.toISOString(),
      snippet: buildSearchSnippet(mergedContent, normalizedQuery),
    };
  });

  return {
    items,
    hasMore,
    nextCursor: hasMore && pageRows.length > 0
      ? encodeChannelSearchCursor(pageRows[pageRows.length - 1])
      : null,
  };
}
