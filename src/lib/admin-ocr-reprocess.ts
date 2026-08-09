import { prisma } from "@/lib/db";

const FAILURE_EVENT_STATUSES = new Set(["error", "failed"]);
export const TERMINAL_FAILURE_EVENT_STATUSES = new Set(["error", "failed"]);
const ACTIVE_REQUEST_STATUSES = new Set(["pending", "running"]);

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

export function buildOcrFailureEventHash(input: {
  occurredAt: Date;
  failedImageKey: string;
  stage: string;
  provider: string;
  status: string;
  errorCode?: string | null;
  fallbackReason?: string | null;
  accountName?: string | null;
}) {
  return [
    input.occurredAt.toISOString(),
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
  const imageRows = await prisma.messageImage.findMany({
    where: { imageKey: { in: rootImageKeys } },
    select: {
      imageKey: true,
      message: {
        select: {
          feishuMsgId: true,
          createdAt: true,
          channelId: true,
          channel: { select: { name: true } },
        },
      },
    },
  });
  const imageRowByKey = new Map(imageRows.map((row) => [row.imageKey, row]));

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

  const inserted = await prisma.ocrFailureEvent.createMany({
    data: rows,
    skipDuplicates: true,
  });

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
            messageCreatedAt: {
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

  const events = await prisma.ocrFailureEvent.findMany({
    where,
    orderBy: [
      { messageCreatedAt: "desc" },
      { occurredAt: "desc" },
    ],
    take: limit,
    include: {
      requests: {
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });

  const rootKeys = Array.from(new Set(events.map((event) => event.rootImageKey)));
  const imageRows = rootKeys.length
    ? await prisma.messageImage.findMany({
        where: { imageKey: { in: rootKeys } },
        select: { imageKey: true, ocrStatus: true, ocrText: true },
      })
    : [];
  const imageByKey = new Map(imageRows.map((row) => [row.imageKey, row]));

  const items = events.map((event) => {
    const latestRequest = event.requests[0] ?? null;
    const currentImage = imageByKey.get(event.rootImageKey) ?? null;
    const currentOcrStatus = currentImage?.ocrStatus ?? "missing";
    const derivedErrorType = deriveOcrErrorType({
      stage: event.stage,
      status: event.status,
      errorCode: event.errorCode,
      fallbackReason: event.fallbackReason,
    });
    const hasActiveRequest = latestRequest?.status === "pending" || latestRequest?.status === "running";
    const actionable = hasActiveRequest || currentOcrStatus !== "success";
    return {
      id: event.id,
      channelId: event.channelId,
      channelName: event.channelName,
      feishuMsgId: event.feishuMsgId,
      messageCreatedAt: event.messageCreatedAt?.toISOString() ?? null,
      occurredAt: event.occurredAt.toISOString(),
      rootImageKey: event.rootImageKey,
      failedImageKey: event.failedImageKey,
      segmentKey: event.segmentKey,
      stage: event.stage,
      provider: event.provider,
      status: event.status,
      errorType: derivedErrorType,
      errorCode: event.errorCode,
      fallbackReason: event.fallbackReason,
      accountName: event.accountName,
      requestStatus: event.requestStatus,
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

  const unresolvedItems = items.filter(
    (item) => item.currentOcrStatus !== "success" || item.latestRequest?.status === "pending" || item.latestRequest?.status === "running",
  );
  const availableErrorTypes = Array.from(new Set(unresolvedItems.map((item) => item.errorType))).sort();
  const errorFiltered = errorType && errorType !== "all"
    ? unresolvedItems.filter((item) => item.errorType === errorType)
    : unresolvedItems;
  const filtered = filters.onlyActionable === false ? errorFiltered : errorFiltered.filter((item) => item.actionable);
  return {
    items: filtered,
    total: filtered.length,
    availableErrorTypes,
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
