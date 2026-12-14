import { prisma } from "@/lib/db";
import { findActionHighlightRanges } from "@/lib/trading-signal";
import type { ChannelFeed } from "@/lib/channel-feed-types";
import { cleanLinkUrl } from "@/lib/ingest-payload";
import { appendUniqueOcrText } from "@/lib/text-normalize";

import {
  readMessageSignalDecisions,
  resolveReadySignalLedgerVersion,
  type MessageSignalDecision,
} from "@/lib/signal-ledger-read";
import { readOverrides, type OverrideKind } from "@/lib/signal-overrides";
import { resolveFeedSignalAction } from "@/lib/signal-actions";

export interface ChannelAccessRow {
  name: string;
  kolNickname: string | null;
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
  focusMessageId: string | null;
}

type ContentMessage = {
  content: string;
  imagesList?: { imageKey?: string; ocrText: string | null }[];
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
};

function sanitizeMessageLinks<T extends ContentMessage["links"]>(links: T): T {
  if (!links?.length) return links;
  return links.map((link) => ({ ...link, url: cleanLinkUrl(link.url) })) as T;
}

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
    focusMessageId: searchParams.get("messageId"),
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
      c."kolNickname",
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
    links: sanitizeMessageLinks(message.links),
    imagesList: undefined,
  };
}

export function mapFeedMessage(message: {
  id: string;
  content: string;
  images: string | null;
  createdAt: Date;
  channelName?: string | null;
  kolNickname?: string | null;
  imagesList: { ocrText: string | null }[];
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
  signalDecision?: MessageSignalDecision | null;
  signalOverride?: OverrideKind | null;
  signalContext?: string;
}) {
  const content = appendUniqueOcrText(
    message.content,
    message.imagesList.map((image) => image.ocrText),
  );
  // The durable ledger is the only classifier. The feed projects the same
  // decision /override pair as /intraday; it never runs a second detector.
  const action = resolveFeedSignalAction(
    message.signalDecision?.action,
    message.signalOverride,
  );
  const ranges = action
    ? findActionHighlightRanges(content, action, {
        reference: message.createdAt,
        channelName: message.channelName,
        kolNickname: message.kolNickname,
        context: message.signalContext,
      })
    : [];
  return {
    id: message.id,
    content,
    images: message.images,
    createdAt: message.createdAt.toISOString(),
    imagesList: [],
    // 富文本的 href、卡片里的链接、语音/文件的下载地址，
    // 都只落在 MessageLink 表里 —— 正文里未必有。
    // 频道流之前完全不读这张表，链接就等于被吞了。
    links: sanitizeMessageLinks(message.links ?? []),
    tradingSignal: action
      ? {
          action,
          matched: message.signalDecision?.matched ?? [],
          confidence: message.signalDecision?.confidence ?? 0,
        }
      : null,
    tradingHighlights: ranges.map((range) => ({
      start: range.start,
      end: range.end,
      tone: range.action,
    })),
  };
}

type FeedSignalSource = {
  id: string;
  content: string;
  createdAt: Date;
  imagesList: { ocrText: string | null }[];
};

function compareFeedSignalSource(
  left: Pick<FeedSignalSource, "id" | "createdAt">,
  right: Pick<FeedSignalSource, "id" | "createdAt">,
): number {
  const byTime = left.createdAt.getTime() - right.createdAt.getTime();
  return byTime !== 0 ? byTime : left.id.localeCompare(right.id);
}

/**
 * Build the same preceding-message context regardless of whether the caller
 * supplied newest-first feed rows or a chronological focused view.
 */
export function buildFeedSignalContexts(
  messages: readonly FeedSignalSource[],
  contextWindow: readonly FeedSignalSource[],
  precedingCount: number,
): Map<string, string> {
  const unique = new Map<string, FeedSignalSource>();
  for (const row of [...contextWindow, ...messages]) unique.set(row.id, row);
  const chronological = [...unique.values()].sort(compareFeedSignalSource);
  const contexts = new Map<string, string>();

  for (const message of messages) {
    const index = chronological.findIndex((row) => row.id === message.id);
    const previous = index > 0
      ? chronological.slice(Math.max(0, index - precedingCount), index)
      : [];
    contexts.set(
      message.id,
      previous
        .map((row) => appendUniqueOcrText(
          row.content,
          row.imagesList.map((image) => image.ocrText),
        ))
        .join("\n"),
    );
  }
  return contexts;
}

async function loadFeedSignalAnnotations(
  channelId: string,
  messages: readonly FeedSignalSource[],
  contextAfter: number,
): Promise<{
  decisions: Awaited<ReturnType<typeof readMessageSignalDecisions>>;
  overrides: Awaited<ReturnType<typeof readOverrides>>;
  contexts: Map<string, string>;
}> {
  const [version, overrides] = await Promise.all([
    resolveReadySignalLedgerVersion(),
    readOverrides(messages.map((message) => message.id)),
  ]);
  let contextWindow: FeedSignalSource[] = [];
  if (contextAfter > 0 && messages.length > 0) {
    const oldest = [...messages].sort(compareFeedSignalSource)[0];
    if (oldest) {
      contextWindow = await prisma.message.findMany({
        where: {
          channelId,
          OR: [
            { createdAt: { lt: oldest.createdAt } },
            { createdAt: oldest.createdAt, id: { lt: oldest.id } },
          ],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: contextAfter,
        select: {
          id: true,
          content: true,
          createdAt: true,
          imagesList: {
            where: { ocrStatus: "success" },
            select: { ocrText: true },
          },
        },
      });
    }
  }
  const decisions = await readMessageSignalDecisions({
    messageIds: [...messages, ...contextWindow].map((message) => message.id),
    channelId,
    version,
  });
  const contexts = buildFeedSignalContexts(messages, contextWindow, contextAfter);
  return { decisions, overrides, contexts };
}

async function loadFocusedChannelFeed(
  channelId: string,
  access: ChannelAccessRow,
  focusMessageId: string,
): Promise<ChannelFeed> {
  const focus = await prisma.message.findFirst({
    where: { id: focusMessageId, channelId },
    select: { id: true, createdAt: true },
  });

  if (!focus) {
    return loadChannelFeed(channelId, access, {
      page: 1,
      pageSize: 20,
      includeTotal: false,
      beforeDate: null,
      useCursor: false,
      focusMessageId: null,
    });
  }

  const contextSize = 6;
  const [newer, target, older] = await Promise.all([
    prisma.message.findMany({
      where: { channelId, createdAt: { gt: focus.createdAt } },
      orderBy: { createdAt: "asc" },
      take: contextSize,
      select: {
        id: true,
        content: true,
        images: true,
        createdAt: true,
        imagesList: {
          where: { ocrStatus: "success" },
          select: { ocrText: true },
        },
        links: {
          select: { id: true, url: true, urlType: true, fetchStatus: true },
        },
      },
    }),
    prisma.message.findFirst({
      where: { id: focus.id, channelId },
      select: {
        id: true,
        content: true,
        images: true,
        createdAt: true,
        imagesList: {
          where: { ocrStatus: "success" },
          select: { ocrText: true },
        },
        links: {
          select: { id: true, url: true, urlType: true, fetchStatus: true },
        },
      },
    }),
    prisma.message.findMany({
      where: { channelId, createdAt: { lt: focus.createdAt } },
      orderBy: { createdAt: "desc" },
      take: contextSize + 1,
      select: {
        id: true,
        content: true,
        images: true,
        createdAt: true,
        imagesList: {
          where: { ocrStatus: "success" },
          select: { ocrText: true },
        },
        links: {
          select: { id: true, url: true, urlType: true, fetchStatus: true },
        },
      },
    }),
  ]);

  if (!target) {
    return loadChannelFeed(channelId, access, {
      page: 1,
      pageSize: 20,
      includeTotal: false,
      beforeDate: null,
      useCursor: false,
      focusMessageId: null,
    });
  }

  const visibleOlder = older.slice(0, contextSize);
  const hasMore = older.length > contextSize;
  const orderedMessages = [...newer.reverse(), target, ...visibleOlder];
  const annotations = await loadFeedSignalAnnotations(
    channelId,
    orderedMessages,
    5,
  );
  const nextCursor = hasMore
    ? visibleOlder.at(-1)?.createdAt.toISOString() ?? null
    : null;

  return {
    channel: { name: access.name, icon: access.icon, description: access.description },
    messages: orderedMessages.map((message) =>
      mapFeedMessage({
        ...message,
        channelName: access.name,
        kolNickname: access.kolNickname,
        signalDecision: annotations.decisions.get(message.id),
        signalOverride: annotations.overrides.get(message.id),
        signalContext: annotations.contexts.get(message.id),
      }),
    ),
    lastReadAt: access.lastReadAt?.toISOString() ?? null,
    focusMessageId: focus.id,
    pagination: {
      page: 1,
      pageSize: orderedMessages.length,
      total: null,
      totalPages: null,
      hasMore,
      nextCursor,
    },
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

export async function loadChannelFeed(
  channelId: string,
  access: ChannelAccessRow,
  params: FeedPageParams,
): Promise<ChannelFeed> {
  if (params.focusMessageId) {
    return loadFocusedChannelFeed(channelId, access, params.focusMessageId);
  }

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

  const hasMore = total !== null ? params.page * params.pageSize < total : messages.length > params.pageSize;
  const pageMessages = messages.slice(0, params.pageSize);
  const annotations = await loadFeedSignalAnnotations(channelId, pageMessages, 5);
  const nextCursor = hasMore
    ? pageMessages.at(-1)?.createdAt.toISOString() ?? null
    : null;

  return {
    channel: { name: access.name, icon: access.icon, description: access.description },
    messages: pageMessages.map((message) =>
      mapFeedMessage({
        ...message,
        channelName: access.name,
        kolNickname: access.kolNickname,
        signalDecision: annotations.decisions.get(message.id),
        signalOverride: annotations.overrides.get(message.id),
        signalContext: annotations.contexts.get(message.id),
      }),
    ),
    lastReadAt: access.lastReadAt?.toISOString() ?? null,
    focusMessageId: null,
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
