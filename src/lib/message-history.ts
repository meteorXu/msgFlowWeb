import { prisma } from "@/lib/db";
import { deleteCache } from "@/lib/cache";
import { logInfo, logWarn } from "@/lib/server-log";

const DEFAULT_RETENTION_DAYS = 7;
const DEFAULT_BATCH_SIZE = 500;
const MAX_BATCH_SIZE = 2_000;

export interface ArchiveResearchMessagesOptions {
  retentionDays?: number;
  batchSize?: number;
  dryRun?: boolean;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value as number)));
}

function serialize(value: unknown): string | null {
  if (value == null) return null;
  return JSON.stringify(value);
}

export function selectArchivedMessageIdsForDeletion(
  selectedMessageIds: readonly string[],
  archivedOriginalMessageIds: readonly string[],
): string[] {
  const archivedIds = new Set(archivedOriginalMessageIds);
  return selectedMessageIds.filter((id) => archivedIds.has(id));
}

export async function archiveResearchMessages(options: ArchiveResearchMessagesOptions = {}) {
  const retentionDays = clampInt(options.retentionDays, DEFAULT_RETENTION_DAYS, 1, 365);
  const batchSize = clampInt(options.batchSize, DEFAULT_BATCH_SIZE, 1, MAX_BATCH_SIZE);
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const dryRun = options.dryRun === true;

  const rows = await prisma.message.findMany({
    where: {
      createdAt: { lt: cutoff },
      channel: { category: "research" },
    },
    orderBy: { createdAt: "asc" },
    take: batchSize,
    include: {
      channel: { select: { name: true, icon: true } },
      imagesList: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          imageKey: true,
          ocrText: true,
          ocrStatus: true,
          createdAt: true,
        },
      },
      links: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          url: true,
          urlType: true,
          extractedText: true,
          fetchStatus: true,
          fetchedAt: true,
          errorMessage: true,
          createdAt: true,
        },
      },
      artifacts: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          linkId: true,
          kind: true,
          status: true,
          content: true,
          rawText: true,
          model: true,
          provider: true,
          inputTokens: true,
          outputTokens: true,
          cost: true,
          errorMessage: true,
          sourceHash: true,
          sequence: true,
          startSec: true,
          endSec: true,
          meta: true,
          startedAt: true,
          finishedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      },
    },
  });

  if (rows.length === 0 || dryRun) {
    logInfo("message_history", "archive_skipped", {
      dryRun,
      retentionDays,
      batchSize,
      cutoff: cutoff.toISOString(),
      candidateCount: rows.length,
    });
    return {
      ok: true,
      dryRun,
      retentionDays,
      batchSize,
      cutoff: cutoff.toISOString(),
      candidateCount: rows.length,
      archived: 0,
      deleted: 0,
    };
  }

  const archiveRows = rows.map((message) => ({
    originalMessageId: message.id,
    channelId: message.channelId,
    channelName: message.channel.name,
    channelIcon: message.channel.icon,
    feishuMsgId: message.feishuMsgId,
    content: message.content,
    images: message.images,
    messageCreatedAt: message.createdAt,
    ingestedAt: message.ingestedAt,
    imageCount: message.imagesList.length,
    linkCount: message.links.length,
    artifactCount: message.artifacts.length,
    imagesJson: serialize(message.imagesList),
    linksJson: serialize(message.links),
    artifactsJson: serialize(message.artifacts),
  }));
  const ids = rows.map((message) => message.id);

  const result = await prisma.$transaction(async (tx) => {
    const created = await tx.messageHistory.createMany({
      data: archiveRows,
      skipDuplicates: true,
    });
    const archivedRows = await tx.messageHistory.findMany({
      where: { originalMessageId: { in: ids } },
      select: { originalMessageId: true },
    });
    const deletableIds = selectArchivedMessageIdsForDeletion(
      ids,
      archivedRows.map((row) => row.originalMessageId),
    );
    const deleted = await tx.message.deleteMany({
      where: { id: { in: deletableIds } },
    });
    return { created: created.count, deleted: deleted.count, deletableCount: deletableIds.length };
  });

  if (result.created !== rows.length) {
    logWarn("message_history", "archive_duplicate_or_partial", {
      selected: rows.length,
      created: result.created,
      deletable: result.deletableCount,
      deleted: result.deleted,
    });
  }

  await deleteCache(["api:research:sources:v1"]);
  logInfo("message_history", "archive_completed", {
    retentionDays,
    cutoff: cutoff.toISOString(),
    selected: rows.length,
    archived: result.created,
    deletable: result.deletableCount,
    deleted: result.deleted,
  });

  return {
    ok: true,
    dryRun,
    retentionDays,
    batchSize,
    cutoff: cutoff.toISOString(),
    candidateCount: rows.length,
    archived: result.created,
    deleted: result.deleted,
  };
}
