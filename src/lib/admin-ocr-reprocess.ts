import { prisma } from "@/lib/db";

const FAILURE_EVENT_STATUSES = new Set(["error", "failed"]);
export const TERMINAL_FAILURE_EVENT_STATUSES = new Set(["error", "failed"]);
const ACTIVE_REQUEST_STATUSES = new Set(["pending", "running"]);
const MIN_EVENT_SCAN = 100;
const MAX_EVENT_SCAN = 1_000;

export interface OcrFailureSyncEventInput {
  ts?: string | null;
  channelName?: string | null;
  channelUuid?: string | null;
  messageId?: string | null;
  imageKey?: string | null;
  stage?: string | null;
  provider?: string | null;
  status?: string | null;
  errorCode?: string | null;
  fallbackReason?: string | null;
  accountName?: string | null;
  imageHash?: string | null;
  dimensions?: string | null;
  imageSize?: number | null;
  attempts?: number | null;
  sourceDate?: string | null;
}

export function isTerminalOcrFailureEventStatus(status: string | null | undefined) {
  return Boolean(status && TERMINAL_FAILURE_EVENT_STATUSES.has(status));
}

export interface AdminOcrFailureFilters {
  q?: string;
  channelName?: string;
  errorType?: string;
  from?: string;
  to?: string;
  requestStatus?: string;
  onlyActionable?: boolean;
  limit?: number;
}

export function boundedOcrFailureEventScanLimit(limit: number): number {
  return Math.min(Math.max(limit * 5, MIN_EVENT_SCAN), MAX_EVENT_SCAN);
}

function cleanText(value: unknown, max = 500): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  if (!normalized) return null;
  return normalized.slice(0, max);
}

function cleanRequiredText(value: unknown, fallback: string, max = 200): string {
  return cleanText(value, max) ?? fallback;
}

function parseShanghaiDateTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = value.trim().replace(" ", "T");
  if (!normalized) return null;
  const withZone = normalized.endsWith("Z") || /[+-]\d\d:\d\d$/.test(normalized)
    ? normalized
    : `${normalized}+08:00`;
  const parsed = new Date(withZone);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function splitFailedImageKey(imageKey: string | null | undefined) {
  const normalized = String(imageKey ?? "").trim();
  if (!normalized) return { rootImageKey: "", failedImageKey: "", segmentKey: null as string | null };
  const hashIndex = normalized.indexOf("#");
  if (hashIndex < 0) {
    return { rootImageKey: normalized, failedImageKey: normalized, segmentKey: null as string | null };
  }
  return {
    rootImageKey: normalized.slice(0, hashIndex),
    failedImageKey: normalized,
    segmentKey: normalized.slice(hashIndex + 1) || null,
  };
}

/**
 * The identity of a failure is the failure itself, not the moment it was
 * seen.
 *
 * The hash used to carry the timestamp, so every attempt of the same broken
 * picture wrote a new row: the table held 119639 rows and 78919 of them were
 * the same image key, which is carried by 176438 messages - about 114
 * attempts for the same picture. The picture is gone at the source and will
 * never come back, so every attempt was the same failure again.
 *
 * Without the timestamp the same failure collapses into one row, and the
 * sync updates that row (when it happened last, how many attempts).
 */
export function buildOcrFailureEventHash(input: {
  occurredAt?: Date;
  failedImageKey: string;
  stage: string;
  provider: string;
  status: string;
  errorCode?: string | null;
  fallbackReason?: string | null;
  accountName?: string | null;
}) {
  return [
    input.failedImageKey,
    input.stage,
    input.provider,
    input.status,
    input.errorCode ?? "",
    input.fallbackReason ?? "",
    input.accountName ?? "",
  ].join("|");
}

function looksLikeFeishuMsgId(value: string | null | undefined) {
  return typeof value === "string" && value.startsWith("om_");
}

function normalizeErrorText(value: string | null | undefined) {
  return String(value ?? "").trim().toLowerCase();
}

export function deriveOcrErrorType(input: {
  stage?: string | null;
  status?: string | null;
  errorCode?: string | null;
  fallbackReason?: string | null;
}) {
  const stage = normalizeErrorText(input.stage);
  const status = normalizeErrorText(input.status);
  const errorCode = normalizeErrorText(input.errorCode);
  const fallbackReason = normalizeErrorText(input.fallbackReason);
  const haystack = [stage, status, errorCode, fallbackReason].filter(Boolean).join(" ");

  if (stage === "download") {
    if (haystack.includes("401") || haystack.includes("unauthorized")) return "download_401";
    if (haystack.includes("timeout")) return "download_timeout";
    if (haystack.includes("invalid_image_key")) return "download_invalid_key";
    return "download_error";
  }
  if (haystack.includes("truncated")) return "provider_truncated";
  if (haystack.includes("reject")) return "provider_rejected";
  if (haystack.includes("timeout")) return "provider_timeout";
  if (haystack.includes("empty")) return "empty_result";
  if (haystack.includes("quality")) return "quality_rejected";
  if (haystack.includes("long split") || haystack.includes("long_image_split") || stage.includes("split")) {
    return "long_split_error";
  }
  if (status === "retry_split") return "retry_split";
  if (status === "incomplete") return "incomplete";
  if (stage && status) return `${stage}_${status}`.replace(/[^a-z0-9_]+/g, "_");
  if (stage) return stage.replace(/[^a-z0-9_]+/g, "_");
  if (status) return status.replace(/[^a-z0-9_]+/g, "_");
  return "unknown";
}

export async function syncOcrFailureEvents(events: OcrFailureSyncEventInput[]) {
  if (!Array.isArray(events) || events.length === 0) {
    return { created: 0, skipped: 0 };
  }

  const normalized = events.flatMap((event) => {
    const rawStatus = cleanText(event.status, 64);
    if (!rawStatus || !FAILURE_EVENT_STATUSES.has(rawStatus)) return [];
    const failedImage = splitFailedImageKey(event.imageKey);
    if (!failedImage.failedImageKey) return [];
    const occurredAt = parseShanghaiDateTime(event.ts);
    if (!occurredAt) return [];
    return [{
      occurredAt,
      sourceDate: cleanText(event.sourceDate, 32),
      channelId: cleanText(event.channelUuid, 64),
      channelName: cleanRequiredText(event.channelName, "unknown", 120),
      feishuMsgIdFromLog: looksLikeFeishuMsgId(event.messageId) ? String(event.messageId) : null,
      loggedMessageId: cleanRequiredText(event.messageId, failedImage.failedImageKey, 191),
      rootImageKey: failedImage.rootImageKey,
      failedImageKey: failedImage.failedImageKey,
      segmentKey: failedImage.segmentKey,
      stage: cleanRequiredText(event.stage, "unknown", 64),
      provider: cleanRequiredText(event.provider, "unknown", 64),
      status: rawStatus,
      errorCode: cleanText(event.errorCode, 1000),
      fallbackReason: cleanText(event.fallbackReason, 255),
      accountName: cleanText(event.accountName, 128),
      imageHash: cleanText(event.imageHash, 128),
      dimensions: cleanText(event.dimensions, 64),
      imageSize: Number.isFinite(event.imageSize) ? Number(event.imageSize) : null,
      attempts: Number.isFinite(event.attempts) ? Number(event.attempts) : null,
    }];
  });

  if (normalized.length === 0) {
    return { created: 0, skipped: events.length };
  }

  const rootImageKeys = Array.from(new Set(normalized.map((item) => item.rootImageKey)));
  // One row per image key.
  //
  // The map below only keeps one row per key, but the lookup read every row
  // that carries the key - and one picture is carried by 178469 messages, so
  // the sync read 178469 joined rows into the application and filled the
  // memory of the container within seconds of the start.
  const imageRows = await prisma.$queryRaw<Array<{
    imageKey: string;
    feishuMsgId: string | null;
    createdAt: Date | null;
    channelId: string | null;
    channelName: string | null;
  }>>`
    SELECT keys.key AS "imageKey",
           found."feishuMsgId",
           found."createdAt",
           found."channelId",
           found."channelName"
    FROM unnest(${rootImageKeys}::text[]) AS keys(key)
    LEFT JOIN LATERAL (
      SELECT message."feishuMsgId",
             message."createdAt",
             message."channelId",
             channel.name AS "channelName"
      FROM "MessageImage" AS image
      JOIN "Message" AS message ON message.id = image."messageId"
      LEFT JOIN "Channel" AS channel ON channel.id = message."channelId"
      WHERE image."imageKey" = keys.key
      LIMIT 1
    ) AS found ON true
  `;
  const imageRowByKey = new Map(imageRows.map((row) => [
    row.imageKey,
    {
      imageKey: row.imageKey,
      message: {
        feishuMsgId: row.feishuMsgId,
        createdAt: row.createdAt,
        channelId: row.channelId,
        channel: { name: row.channelName },
      },
    },
  ]));

  const deduped = new Map<string, {
    eventHash: string;
    occurredAt: Date;
    sourceDate: string | null;
    channelId: string | null;
    channelName: string;
    feishuMsgId: string | null;
    loggedMessageId: string;
    messageCreatedAt: Date | null;
    rootImageKey: string;
    failedImageKey: string;
    segmentKey: string | null;
    stage: string;
    provider: string;
    status: string;
    errorCode: string | null;
    fallbackReason: string | null;
    accountName: string | null;
    imageHash: string | null;
    dimensions: string | null;
    imageSize: number | null;
    attempts: number | null;
  }>();

  for (const item of normalized) {
    const matched = imageRowByKey.get(item.rootImageKey);
    const eventHash = buildOcrFailureEventHash({
      occurredAt: item.occurredAt,
      failedImageKey: item.failedImageKey,
      stage: item.stage,
      provider: item.provider,
      status: item.status,
      errorCode: item.errorCode,
      fallbackReason: item.fallbackReason,
      accountName: item.accountName,
    });
    deduped.set(eventHash, {
      eventHash,
      occurredAt: item.occurredAt,
      sourceDate: item.sourceDate,
      channelId: matched?.message.channelId ?? item.channelId,
      channelName: matched?.message.channel.name ?? item.channelName,
      feishuMsgId: matched?.message.feishuMsgId ?? item.feishuMsgIdFromLog,
      loggedMessageId: item.loggedMessageId,
      messageCreatedAt: matched?.message.createdAt ?? null,
      rootImageKey: item.rootImageKey,
      failedImageKey: item.failedImageKey,
      segmentKey: item.segmentKey,
      stage: item.stage,
      provider: item.provider,
      status: item.status,
      errorCode: item.errorCode,
      fallbackReason: item.fallbackReason,
      accountName: item.accountName,
      imageHash: item.imageHash,
      dimensions: item.dimensions,
      imageSize: item.imageSize,
      attempts: item.attempts,
    });
  }

  const rows = Array.from(deduped.values());
  if (!rows.length) {
    return { created: 0, skipped: events.length };
  }

  // The failure is the same one, so the existing row is updated instead of a
  // new row being written for every attempt: the last time it happened and
  // how many attempts it took are the facts worth keeping.
  const existing = await prisma.ocrFailureEvent.findMany({
    where: { eventHash: { in: rows.map((row) => row.eventHash) } },
    select: { eventHash: true, occurredAt: true, attempts: true },
  });
  const existingByHash = new Map(existing.map((row) => [row.eventHash, row]));
  const updates = rows.filter((row) => existingByHash.has(row.eventHash));
  for (const row of updates) {
    const previous = existingByHash.get(row.eventHash)!;
    const occurredAt =
      previous.occurredAt && previous.occurredAt > row.occurredAt
        ? previous.occurredAt
        : row.occurredAt;
    const attempts = Math.max(previous.attempts ?? 0, row.attempts ?? 0) + 1;
    await prisma.ocrFailureEvent.update({
      where: { eventHash: row.eventHash },
      data: { occurredAt, attempts, updatedAt: new Date() },
    });
  }

  const fresh = rows.filter((row) => !existingByHash.has(row.eventHash));
  const inserted = fresh.length
    ? await prisma.ocrFailureEvent.createMany({
        data: fresh,
        skipDuplicates: true,
      })
    : { count: 0 };

  return {
    created: inserted.count,
    skipped: rows.length - inserted.count,
  };
}

export async function listAdminOcrFailures(filters: AdminOcrFailureFilters) {
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 500);
  const requestStatus = cleanText(filters.requestStatus, 32);
  const errorType = cleanText(filters.errorType, 64);
  const q = cleanText(filters.q, 120);
  const channelName = cleanText(filters.channelName, 120);
  const from = parseShanghaiDateTime(filters.from ? filters.from.replace("T", " ") : null);
  const to = parseShanghaiDateTime(filters.to ? filters.to.replace("T", " ") : null);

  const where = {
    AND: [
      { requestStatus: { not: "resolved" } },
      { status: { in: Array.from(TERMINAL_FAILURE_EVENT_STATUSES) } },
      ...(requestStatus && requestStatus !== "all" && requestStatus !== "resolved" ? [{ requestStatus }] : []),
      ...(channelName ? [{ channelName: { contains: channelName, mode: "insensitive" as const } }] : []),
      ...(from || to
        ? [{
            occurredAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }]
        : []),
      ...(q
        ? [{
            OR: [
              { channelName: { contains: q, mode: "insensitive" as const } },
              { feishuMsgId: { contains: q, mode: "insensitive" as const } },
              { rootImageKey: { contains: q, mode: "insensitive" as const } },
              { failedImageKey: { contains: q, mode: "insensitive" as const } },
              { errorCode: { contains: q, mode: "insensitive" as const } },
            ],
          }]
        : []),
    ],
  };

  const eventScanLimit = boundedOcrFailureEventScanLimit(limit);
  const fetchedEvents = await prisma.ocrFailureEvent.findMany({
    where,
    orderBy: [
      { messageCreatedAt: "desc" },
      { occurredAt: "desc" },
    ],
    take: eventScanLimit + 1,
    include: {
      requests: {
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  const hasMore = fetchedEvents.length > eventScanLimit;
  const events = fetchedEvents.slice(0, eventScanLimit);

  // 按 rootImageKey 分组聚合
  const groupedByImage = new Map<string, typeof events>();
  for (const event of events) {
    const key = event.rootImageKey;
    if (!groupedByImage.has(key)) {
      groupedByImage.set(key, []);
    }
    groupedByImage.get(key)!.push(event);
  }

  const rootKeys = Array.from(groupedByImage.keys());
  // One row per image key: the map below keeps one row per key anyway, and
  // one picture is carried by 178469 messages, so the plain lookup read all
  // of them into the application.
  const imageRows = rootKeys.length
    ? await prisma.$queryRaw<Array<{ imageKey: string; ocrStatus: string; ocrText: string | null }>>`
        SELECT DISTINCT ON ("imageKey") "imageKey", "ocrStatus", "ocrText"
        FROM "MessageImage"
        WHERE "imageKey" = ANY(${rootKeys}::text[])
        ORDER BY "imageKey", id
      `
    : [];
  const imageByKey = new Map(imageRows.map((row) => [row.imageKey, row]));

  // 为每张图片创建一个聚合记录
  const items = Array.from(groupedByImage.entries()).map(([rootImageKey, imageEvents]) => {
    // 使用最新的事件作为主记录
    const latestEvent = imageEvents[0];
    const allEventIds = imageEvents.map(e => e.id);
    const failureCount = imageEvents.length;

    // 收集所有错误类型
    const errorTypes = imageEvents.map(e => deriveOcrErrorType({
      stage: e.stage,
      status: e.status,
      errorCode: e.errorCode,
      fallbackReason: e.fallbackReason,
    }));
    const uniqueErrorTypes = Array.from(new Set(errorTypes));

    // 收集所有失败的 provider
    const providers = Array.from(new Set(imageEvents.map(e => e.provider)));

    // 获取最新的重试请求
    const allRequests = imageEvents.flatMap(e => e.requests);
    const latestRequest = allRequests.sort((a, b) =>
      b.createdAt.getTime() - a.createdAt.getTime()
    )[0] ?? null;

    const currentImage = imageByKey.get(rootImageKey) ?? null;
    const currentOcrStatus = currentImage?.ocrStatus ?? "missing";
    const hasActiveRequest = latestRequest?.status === "pending" || latestRequest?.status === "running";
    const actionable = hasActiveRequest || currentOcrStatus !== "success";

    return {
      id: latestEvent.id, // 用于单个操作的主 ID
      allEventIds, // 所有关联的失败事件 ID
      failureCount, // 失败次数
      channelId: latestEvent.channelId,
      channelName: latestEvent.channelName,
      feishuMsgId: latestEvent.feishuMsgId,
      messageCreatedAt: latestEvent.messageCreatedAt?.toISOString() ?? null,
      occurredAt: latestEvent.occurredAt.toISOString(),
      firstOccurredAt: imageEvents[imageEvents.length - 1].occurredAt.toISOString(),
      rootImageKey,
      failedImageKey: latestEvent.failedImageKey,
      segmentKey: latestEvent.segmentKey,
      stage: latestEvent.stage,
      provider: providers.join(", "),
      status: latestEvent.status,
      errorType: uniqueErrorTypes[0], // 用于筛选的主错误类型
      allErrorTypes: uniqueErrorTypes, // 所有错误类型
      errorCode: latestEvent.errorCode,
      fallbackReason: latestEvent.fallbackReason,
      accountName: latestEvent.accountName,
      requestStatus: latestEvent.requestStatus,
      currentOcrStatus,
      currentOcrTextLength: currentImage?.ocrText?.length ?? 0,
      latestRequest: latestRequest
        ? {
            id: latestRequest.id,
            status: latestRequest.status,
            note: latestRequest.note,
            lastError: latestRequest.lastError,
            createdAt: latestRequest.createdAt.toISOString(),
            completedAt: latestRequest.completedAt?.toISOString() ?? null,
          }
        : null,
      actionable,
    };
  });

  // 按最新失败时间排序
  items.sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime());

  // 应用 limit
  const limitedItems = items.slice(0, limit);

  const availableErrorTypes = Array.from(new Set(limitedItems.flatMap((item) => item.allErrorTypes))).sort();
  const errorFiltered = errorType && errorType !== "all"
    ? limitedItems.filter((item) => item.allErrorTypes.includes(errorType))
    : limitedItems;
  const filtered = filters.onlyActionable === false ? errorFiltered : errorFiltered.filter((item) => item.actionable);

  return {
    items: filtered,
    total: filtered.length,
    availableErrorTypes,
    hasMore,
  };
}

export async function createAdminOcrReprocessRequest(failureEventId: string, adminId: string, note?: string | null) {
  const event = await prisma.ocrFailureEvent.findUnique({
    where: { id: failureEventId },
  });
  if (!event) {
    throw new Error("OCR failure event not found");
  }
  if (!event.channelId || !event.feishuMsgId) {
    throw new Error("This OCR failure is missing channel/message context and cannot be reprocessed");
  }

  const existing = await prisma.ocrReprocessRequest.findFirst({
    where: {
      failureEventId,
      status: { in: ["pending", "running"] },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    return { request: existing, reused: true };
  }

  const request = await prisma.ocrReprocessRequest.create({
    data: {
      failureEventId,
      channelId: event.channelId,
      channelName: event.channelName,
      feishuMsgId: event.feishuMsgId,
      rootImageKey: event.rootImageKey,
      failedImageKey: event.failedImageKey,
      segmentKey: event.segmentKey,
      messageCreatedAt: event.messageCreatedAt,
      requestedByAdminId: adminId,
      note: cleanText(note, 300),
    },
  });

  await prisma.ocrFailureEvent.update({
    where: { id: failureEventId },
    data: {
      requestStatus: "queued",
      latestRequestAt: new Date(),
    },
  });

  return { request, reused: false };
}

export async function createAdminOcrReprocessRequests(
  failureEventIds: string[],
  adminId: string,
  note?: string | null,
) {
  const ids = Array.from(new Set(failureEventIds.map((id) => cleanText(id, 64)).filter((id): id is string => Boolean(id))));
  const created: string[] = [];
  const reused: string[] = [];
  const failed: Array<{ id: string; error: string }> = [];

  for (const id of ids) {
    try {
      const result = await createAdminOcrReprocessRequest(id, adminId, note);
      (result.reused ? reused : created).push(id);
    } catch (error) {
      failed.push({
        id,
        error: error instanceof Error ? error.message : "Failed to create OCR reprocess request",
      });
    }
  }

  return { created, reused, failed };
}

export async function claimInternalOcrReprocessRequests(limit = 20) {
  const pending = await prisma.ocrReprocessRequest.findMany({
    where: { status: "pending" },
    orderBy: { createdAt: "asc" },
    take: Math.min(Math.max(limit, 1), 100),
  });

  const claimedIds: string[] = [];
  for (const request of pending) {
    const updated = await prisma.ocrReprocessRequest.updateMany({
      where: { id: request.id, status: "pending" },
      data: {
        status: "running",
        claimedAt: new Date(),
      },
    });
    if (updated.count === 1) {
      claimedIds.push(request.id);
    }
  }

  if (!claimedIds.length) {
    return [];
  }

  await prisma.ocrFailureEvent.updateMany({
    where: { id: { in: pending.map((item) => item.failureEventId).filter((value): value is string => Boolean(value)) } },
    data: { requestStatus: "running" },
  });

  return prisma.ocrReprocessRequest.findMany({
    where: { id: { in: claimedIds } },
    orderBy: { createdAt: "asc" },
  });
}

export async function reportInternalOcrReprocessResult(
  requestId: string,
  status: "success" | "failed" | "cancelled",
  errorMessage?: string | null,
) {
  const request = await prisma.ocrReprocessRequest.update({
    where: { id: requestId },
    data: {
      status,
      lastError: cleanText(errorMessage, 1000),
      completedAt: new Date(),
    },
  });

  if (request.failureEventId) {
    await prisma.ocrFailureEvent.update({
      where: { id: request.failureEventId },
      data: status === "success"
        ? { requestStatus: "resolved", resolvedAt: new Date() }
        : { requestStatus: status === "failed" ? "failed" : "open" },
    });
  }

  return request;
}
