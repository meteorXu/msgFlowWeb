import { prisma } from "@/lib/db";
import { appendUniqueOcrText } from "@/lib/text-normalize";

export interface ChannelAccessRow {
  name: string;
  icon: string | null;
  description: string | null;
  lastReadAt: Date | null;
  allowed: boolean;
}

export interface PageParams {
  page: number;
  pageSize: number;
  includeTotal: boolean;
}

export interface ContentPageParams extends PageParams {
  includeOcr: boolean;
  targetMessageId: string | null;
}

export interface FeedPageParams extends PageParams {
  beforeDate: Date | null;
  useCursor: boolean;
}

type ContentMessage = {
  content: string;
  imagesList?: { imageKey?: string; ocrText: string | null }[];
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
};

export function normalizeChannelPageParams(searchParams: URLSearchParams): PageParams {
  const parsedPage = parseInt(searchParams.get("page") || "1", 10);
  const parsedPageSize = parseInt(searchParams.get("pageSize") || "20", 10);
  return {
    page: Math.max(1, Number.isFinite(parsedPage) ? parsedPage : 1),
    pageSize: Math.min(50, Math.max(1, Number.isFinite(parsedPageSize) ? parsedPageSize : 20)),
    includeTotal: searchParams.get("includeTotal") === "1",
  };
}

export function normalizeContentPageParams(searchParams: URLSearchParams): ContentPageParams {
  return {
    ...normalizeChannelPageParams(searchParams),
    includeOcr: searchParams.get("includeOcr") === "1",
    targetMessageId: searchParams.get("messageId"),
  };
}

export function normalizeFeedPageParams(searchParams: URLSearchParams): FeedPageParams {
  const beforeParam = searchParams.get("before");
  const beforeDate = beforeParam ? new Date(beforeParam) : null;
  const useCursor = beforeDate instanceof Date && !Number.isNaN(beforeDate.getTime());
  return {
    ...normalizeChannelPageParams(searchParams),
    beforeDate: useCursor ? beforeDate : null,
    useCursor,
  };
}

export async function loadChannelAccess(
  userId: string,
  channelId: string,
  isVip: boolean | undefined,
): Promise<ChannelAccessRow | null> {
  const [access] = await prisma.$queryRaw<ChannelAccessRow[]>`
    SELECT
      c.name,
      c.icon,
      c.description,
      s."lastReadAt",
      (
        (c."isListed" = true AND s.id IS NOT NULL AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW()))
        OR (${isVip === true} AND c.category = 'research')
      ) AS allowed
    FROM "Channel" c
    LEFT JOIN "Subscription" s
      ON s."userId" = ${userId}
     AND s."channelId" = c.id
    WHERE c.id = ${channelId}
      AND c."isActive" = true
    LIMIT 1
  `;
  return access ?? null;
}

export async function resolveTargetMessagePage(
  channelId: string,
  targetMessageId: string | null,
  pageSize: number,
  fallbackPage: number,
): Promise<number> {
  if (!targetMessageId) return fallbackPage;
  const target = await prisma.message.findFirst({
    where: { id: targetMessageId, channelId },
    select: { createdAt: true },
  });
  if (!target) return fallbackPage;
  const newerCount = await prisma.message.count({
    where: {
      channelId,
      createdAt: { gt: target.createdAt },
    },
  });
  return Math.floor(newerCount / pageSize) + 1;
}

export function mapContentMessage<T extends ContentMessage>(message: T, includeOcr: boolean): Omit<T, "imagesList"> & { imagesList: undefined } {
  const ocrTexts = includeOcr
    ? (message.imagesList ?? [])
        .filter((image) => image.ocrText)
        .map((image) => image.ocrText)
    : [];
  return {
    ...message,
    content: appendUniqueOcrText(message.content, ocrTexts),
    imagesList: undefined,
  };
}

export function mapFeedMessage(message: {
  id: string;
  content: string;
  images: string | null;
  createdAt: Date;
  imagesList: { ocrText: string | null }[];
}) {
  return {
    id: message.id,
    content: appendUniqueOcrText(
      message.content,
      message.imagesList.map((image) => image.ocrText),
    ),
    images: message.images,
    createdAt: message.createdAt.toISOString(),
    imagesList: [],
  };
}

export async function loadContentMessages(channelId: string, params: ContentPageParams) {
  const effectivePage = await resolveTargetMessagePage(
    channelId,
    params.targetMessageId,
    params.pageSize,
    params.page,
  );
  const skip = (effectivePage - 1) * params.pageSize;

  const messagesPromise = params.includeOcr
    ? prisma.message.findMany({
        where: { channelId },
        orderBy: { createdAt: "desc" },
        skip,
        take: params.pageSize + 1,
        include: {
          imagesList: {
            where: { ocrStatus: "success" },
            select: { imageKey: true, ocrText: true },
          },
          links: {
            select: { id: true, url: true, urlType: true, fetchStatus: true },
          },
        },
      })
    : prisma.message.findMany({
        where: { channelId },
        orderBy: { createdAt: "desc" },
        skip,
        take: params.pageSize + 1,
        include: {
          links: {
            select: { id: true, url: true, urlType: true, fetchStatus: true },
          },
        },
      });

  const [messages, total] = await Promise.all([
    messagesPromise,
    params.includeTotal
      ? prisma.message.count({ where: { channelId } })
      : Promise.resolve(null as number | null),
  ]);
  const hasMore = total !== null ? effectivePage * params.pageSize < total : messages.length > params.pageSize;
  const pageMessages = messages.slice(0, params.pageSize);
  const mappedMessages = pageMessages.map((message) => mapContentMessage(message, params.includeOcr));

  return {
    messages: mappedMessages,
    total,
    page: effectivePage,
    pageSize: params.pageSize,
    totalPages: total !== null ? Math.ceil(total / params.pageSize) : null,
    hasMore,
    targetMessageId: params.targetMessageId,
  };
}

export async function loadChannelFeed(channelId: string, access: ChannelAccessRow, params: FeedPageParams) {
  const messagesPromise = prisma.message.findMany({
    where: params.useCursor
      ? { channelId, createdAt: { lt: params.beforeDate as Date } }
      : { channelId },
    orderBy: { createdAt: "desc" },
    skip: params.useCursor ? 0 : (params.page - 1) * params.pageSize,
    take: params.pageSize + 1,
    select: {
      id: true,
      content: true,
      images: true,
      createdAt: true,
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
    },
  });

  const [messages, total] = await Promise.all([
    messagesPromise,
    params.includeTotal
      ? prisma.message.count({ where: { channelId } })
      : Promise.resolve(null as number | null),
  ]);

  const hasMore = total !== null ? params.page * params.pageSize < total : messages.length > params.pageSize;
  const pageMessages = messages.slice(0, params.pageSize);
  const nextCursor = hasMore
    ? pageMessages.at(-1)?.createdAt.toISOString() ?? null
    : null;

  return {
    channel: { name: access.name, icon: access.icon, description: access.description },
    messages: pageMessages.map(mapFeedMessage),
    lastReadAt: access.lastReadAt?.toISOString() ?? null,
    pagination: {
      page: params.page,
      pageSize: params.pageSize,
      total,
      totalPages: total !== null ? Math.ceil(total / params.pageSize) : null,
      hasMore,
      nextCursor,
    },
  };
}
