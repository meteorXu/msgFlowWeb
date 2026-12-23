import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  hasIngestMessagePayload,
  parseImageEntries,
  parseLinkEntries,
  type ImageEntry,
  type IngestMessage,
  type LinkEntry,
} from "@/lib/ingest-payload";
import {
  appendUniqueOcrText,
  normalizeHtmlWhitespace,
  stripFeishuPlaceholder,
  stripHtmlMarkup,
  stripImagePlaceholderHtml,
} from "@/lib/text-normalize";
import { enqueueSignalClassificationTasks } from "@/lib/signal-ledger-catchup";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";
import { isSignalClassificationChannel } from "@/lib/signal-classification-scope";

const PROMO_PATTERNS = [
  /(?:加|添加|联系)\s*(?:小植物)?\s*(?:微信|vx|v信)\s*[：:]?\s*[A-Za-z0-9_-]*/gi,
  /(?:加|添加|联系)\s*(?:微信|vx|v信)\s*[：:]?\s*[A-Za-z0-9_-]{4,}/gi,
  /prp\d*/gi,
  /[小植]{0,2}物微信\s*[：:]?/g,
  /微信\s*[：:][A-Za-z0-9]*/g,
  /(?:vx|v信)\s*[：:]/gi,
  /防断更\s*\\?\+?\s*(?:微信|小植物VX)/gi,
  /\b(?:522513733|1980845116)\b/g,
];

export interface IngestRequestMetrics {
  total: number;
  withLinks: number;
  withImages: number;
}

export interface IngestProcessResult {
  newCount: number;
  skipCount: number;
  updatedImageCount: number;
  updatedMessageCount: number;
  cleanedCount: number;
  total: number;
  linkCandidates: number;
  linksCreated: number;
  linksExisting: number;
  createdMessageIds: string[];
  skippedMessageIds: string[];
}

interface ParsedIngestMessage {
  feishuMsgId: string;
  content: string;
  createdAt: Date;
  images: string | null;
  ingestedAt: Date | null;
  imageEntries: ImageEntry[];
  linkEntries: LinkEntry[];
}

interface ImageRow {
  feishuMsgId: string;
  messageId: string;
  imageKey: string;
  ocrText: string | null;
  ocrStatus: ImageEntry["ocrStatus"];
}

/** 库里已存在的一条图记录（用于判断同图是否已经识别过）。 */
export interface ExistingImageRow {
  messageId: string;
  imageKey: string;
  ocrStatus: string | null;
  ocrText: string | null;
}

/** 一条「该把这段 OCR 文字补给这条消息」的指令。 */
export interface ImageOcrPropagation {
  messageId: string;
  imageKey: string;
  /** 有文字时带文字（成功）；终态（资源已删）没有文字 */
  ocrText?: string | null;
  ocrStatus: "success" | "resource_deleted";
}

/**
 * 算出同一张图识别出来的文字该补给哪些消息。
 *
 * 飞书的回复会引用原图，同一个 imageKey 会同时出现在好几条消息上；
 * 采集侧的 OCR 队列按 imageKey 去重，一张图只识别一次。
 * 于是文字只会落到「当时被队列选中」的那条消息上，
 * 其它引用同一张图的消息永远停在 pending ——
 * 页面取图文字只认 ocrStatus='success'，那些消息看上去就是「没有文字」。
 *
 * 2026-11-27 审计：库里 58,231 条 pending，96.7% 属于这种情况
 * （同一张图在别的消息上早就处理完了）。
 *
 * OCR 结果属于「图」，不属于「消息」：谁先识别出来，文字就该给所有引用它的消息。
 *
 * 终态同理：同一张图在一个消息上已经「资源已删」，在别的消息上也是一样的
 * —— 资源没了就是没了，不该让那些消息永远挂在 pending 上。
 * 但「无权限」是按会话判定的，不能跨消息传播。
 */
export function planImageOcrPropagation(
  incoming: Array<{ messageId: string; imageKey: string; ocrText: string | null; ocrStatus: string }>,
  existing: ExistingImageRow[],
): ImageOcrPropagation[] {
  // 每张图当前已知的文字：先看库里已有的，再看这次带回来的。
  const knownText = new Map<string, string>();
  const deletedImages = new Set<string>();
  for (const row of existing) {
    const text = row.ocrText?.trim();
    if (row.ocrStatus === "success" && text) knownText.set(row.imageKey, text);
    if (row.ocrStatus === "resource_deleted") deletedImages.add(row.imageKey);
  }
  for (const row of incoming) {
    const text = row.ocrText?.trim();
    if (row.ocrStatus === "success" && text) knownText.set(row.imageKey, text);
    if (row.ocrStatus === "resource_deleted") deletedImages.add(row.imageKey);
  }
  if (knownText.size === 0 && deletedImages.size === 0) return [];

  const siblingsByImageKey = new Map<string, ExistingImageRow[]>();
  for (const row of existing) {
    const list = siblingsByImageKey.get(row.imageKey) ?? [];
    list.push(row);
    siblingsByImageKey.set(row.imageKey, list);
  }

  const result: ImageOcrPropagation[] = [];
  const seen = new Set<string>();
  for (const row of existing) {
    const key = `${row.messageId}:${row.imageKey}`;
    if (seen.has(key)) continue;
    const ocrText = knownText.get(row.imageKey);
    if (ocrText) {
      if (row.ocrStatus === "success" && row.ocrText?.trim()) continue;
      seen.add(key);
      result.push({ messageId: row.messageId, imageKey: row.imageKey, ocrText, ocrStatus: "success" });
      continue;
    }
    if (deletedImages.has(row.imageKey)) {
      if (row.ocrStatus === "resource_deleted") continue;
      seen.add(key);
      result.push({ messageId: row.messageId, imageKey: row.imageKey, ocrStatus: "resource_deleted" });
    }
  }
  return result;
}

interface LinkCandidate {
  messageId: string;
  url: string;
  urlType: string;
  extractedText: string | null;
  fetchStatus: string;
  fetchedAt: Date | null;
  errorMessage: string | null;
}

const DEFAULT_INGEST_TRANSACTION_TIMEOUT_MS = 15_000;

/**
 * Ingest takes a variable amount of work because a single webhook batch can
 * carry many messages, images and links. Keep the deadline local to this
 * idempotent path instead of changing Prisma's global transaction timeout.
 */
export function resolveIngestTransactionTimeoutMs(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_INGEST_TRANSACTION_TIMEOUT_MS;
  return Math.min(Math.max(Math.trunc(parsed), 5_000), 60_000);
}

/** Beijing is the storage wall-clock for every TIMESTAMP column (readers
 * interpret values as Beijing time via beijingDateLabel / AT TIME ZONE
 * 'Asia/Shanghai'). An external timestamp arrives as an absolute instant
 * (usually a UTC ISO string from the crawler); persisting that instant's Date
 * directly stores the UTC wall clock and drops eight hours. Shift it so the
 * stored wall clock is Beijing.
 */
const BEIJING_OFFSET_MS = 8 * 3_600_000;

export function toBeijingWallClock(instant: Date): Date {
  return new Date(instant.getTime() + BEIJING_OFFSET_MS);
}

function parseExternalInstant(value: unknown): Date | null {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * 抓取侧上报的 ingestedAt。容忍空值/坏值：解析不了就记 null，
 * 不能因为一个坏时间戳把整条消息的入库搞崩。
 */
export function parseIngestedAt(value: unknown): Date | null {
  const instant = parseExternalInstant(value);
  return instant ? toBeijingWallClock(instant) : null;
}
export function getIngestRequestMetrics(messages: IngestMessage[]): IngestRequestMetrics {
  return {
    total: messages.length,
    withLinks: messages.filter((msg) => parseLinkEntries(msg.links).length > 0).length,
    withImages: messages.filter((msg) => parseImageEntries(msg.images).length > 0).length,
  };
}

export function shouldApplyImageStatusUpdate(
  currentStatus: string | null | undefined,
  incomingStatus: ImageEntry["ocrStatus"],
  incomingText: string | null | undefined,
): boolean {
  if (incomingStatus === "success") {
    // A resource that is gone at the source stays gone.
    //
    // The text that arrives later is a stale copy of a picture that was
    // deleted, and one picture is carried by 178324 messages: letting the
    // success overwrite the terminal state rewrote all of them on every
    // ingest, and the next ingest (the source says deleted again) wrote
    // them back. The site spent its memory on that fight.
    if (currentStatus === "resource_deleted") return false;
    return currentStatus !== "success" || !String(incomingText ?? "").trim();
  }
  if (incomingStatus === "failed") {
    return currentStatus !== "success" && currentStatus !== "failed";
  }
  if (incomingStatus === "resource_deleted" || incomingStatus === "resource_permission_failed") {
    return currentStatus !== "success"
      && currentStatus !== "resource_deleted"
      && currentStatus !== "resource_permission_failed";
  }
  return false;
}

export function isPromotionalContent(content: string): boolean {
  return PROMO_PATTERNS.some((pattern) => {
    pattern.lastIndex = 0;
    return pattern.test(content);
  });
}

/**
 * 链接先挪出去，清洗完再换回来。
 *
 * 推广文案的清洗规则里有一条匹配 "prp" 加数字的模式，它会命中 URL 内部 ——
 * "https://x.com/prp123" 里的 "prp123" 被吃掉，链接就变形了。
 * 链接必须原样保留，所以清洗之前先挪成占位符。
 */
const URL_RE = /https?:\/\/[^\s<>"'，。！？；、）】]+/gi;
const URL_PLACEHOLDER = "§url{}§";

export function cleanPromotionalContent(content: string): string {
  const urls: string[] = [];
  const marked = content.replace(URL_RE, (match) => {
    urls.push(match);
    return URL_PLACEHOLDER.replace("{}", String(urls.length - 1));
  });

  const normalized = stripFeishuPlaceholder(stripHtmlMarkup(
    normalizeHtmlWhitespace(stripImagePlaceholderHtml(marked)),
  ));
  const cleaned = PROMO_PATTERNS.reduce((text, pattern) => {
    pattern.lastIndex = 0;
    return text.replace(pattern, "");
  }, normalized);

  // 链接原样放回去；万一有占位符漏了，宁可少一个字也别把占位符存进库
  return cleaned
    .replace(/§url(\d+)§/g, (_, index) => urls[Number(index)] ?? "")
    .replace(/§url\d+§/g, "")
    .trim();
}

export function terminalFailureContentUpdate(
  currentContent: string,
  hasFailedImage: boolean,
): string | null {
  if (!hasFailedImage) return null;
  const nextContent = stripFeishuPlaceholder(currentContent);
  return nextContent === currentContent ? null : nextContent;
}

export function prepareIngestMessages(messages: IngestMessage[]): {
  cleanedCount: number;
  uniqueMessages: ParsedIngestMessage[];
} {
  const validMessages = messages.filter((msg) => Boolean(msg.feishuMsgId && hasIngestMessagePayload(msg)));
  const cleanedCount = validMessages.filter((msg) => {
    if (isPromotionalContent(String(msg.content ?? ""))) return true;
    return parseImageEntries(msg.images).some((entry) => isPromotionalContent(entry.ocrText ?? ""));
  }).length;

  const parsedMessages = validMessages
    .map((msg) => {
      const imageEntries = parseImageEntries(msg.images).map((entry) => ({
        ...entry,
        ocrText: cleanPromotionalContent(entry.ocrText || ""),
      }));
      const imageKeys = imageEntries.map((entry) => entry.imageKey);
      const linkEntries = parseLinkEntries(msg.links);
      return {
        feishuMsgId: msg.feishuMsgId as string,
        content: cleanPromotionalContent(String(msg.content ?? "")),
        createdAt: msg.createdAt
          ? toBeijingWallClock(new Date(msg.createdAt))
          : toBeijingWallClock(new Date()),
        ingestedAt: parseIngestedAt(msg.ingestedAt),
        images: imageKeys.length > 0 ? JSON.stringify(imageKeys) : null,
        imageEntries,
        linkEntries,
      };
    })
    .filter((msg) => msg.content.length > 0 || msg.imageEntries.length > 0 || msg.linkEntries.length > 0);

  return {
    cleanedCount,
    uniqueMessages: Array.from(new Map(parsedMessages.map((msg) => [msg.feishuMsgId, msg])).values()),
  };
}

const MESSAGE_WRITE_BATCH_SIZE = 500;
const IMAGE_ROW_BATCH_SIZE = 100;
const IMAGE_SIBLING_PAGE_SIZE = 500;
const IMAGE_PROPAGATION_STATE_BATCH_SIZE = 50;
const IMAGE_KEY_QUERY_BATCH_SIZE = 500;
const LINK_WRITE_BATCH_SIZE = 100;
const CONTENT_UPDATE_BATCH_SIZE = 500;
const CONTENT_UPDATE_MAX_ATTEMPTS = 2;

type IngestTransactionClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
type IngestMessageState = { id: string; content: string };

type MessageContentTransform = (currentContent: string) => string | null;

interface ClassificationEnqueueContext {
  channelId: string;
  signalContextVersion: number;
}

interface PersistIngestMessagesResult {
  newCount: number;
  createdFeishuMsgIds: string[];
  skippedFeishuMsgIds: string[];
  idByFeishuMsgId: Map<string, string>;
  messageById: Map<string, IngestMessageState>;
}

interface DesiredImageState {
  imageKey: string;
  ocrText: string | null;
  ocrStatus: "success" | "resource_deleted";
}

interface ImageContentUpdateResult {
  updatedImageCount: number;
  updatedMessageCount: number;
  changedMessageIds: string[];
}

function chunkItems<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) {
    chunks.push(items.slice(offset, offset + size));
  }
  return chunks;
}

function ingestTransactionOptions() {
  return {
    maxWait: resolveIngestTransactionTimeoutMs(process.env.INGEST_TRANSACTION_MAX_WAIT_MS),
    timeout: resolveIngestTransactionTimeoutMs(process.env.INGEST_TRANSACTION_TIMEOUT_MS),
  };
}

async function enqueueIngestClassificationTasks(
  tx: IngestTransactionClient,
  context: ClassificationEnqueueContext | null,
  messageIds: Iterable<string>,
  reason: "ingest" | "content_changed",
): Promise<void> {
  if (!context) return;
  const ids = [...new Set(messageIds)];
  if (ids.length === 0) return;
  await enqueueSignalClassificationTasks(
    tx,
    ids.map((messageId) => ({
      sourceTable: "Message" as const,
      sourceId: messageId,
      channelId: context.channelId,
      signalContextVersion: context.signalContextVersion,
      reason,
    })),
  );
}

async function persistIngestMessages(
  channelId: string,
  messages: ParsedIngestMessage[],
  classificationContext: ClassificationEnqueueContext | null,
): Promise<PersistIngestMessagesResult> {
  const idByFeishuMsgId = new Map<string, string>();
  const messageById = new Map<string, IngestMessageState>();
  const createdFeishuMsgIds: string[] = [];
  const skippedFeishuMsgIds: string[] = [];
  let newCount = 0;

  for (const batch of chunkItems(messages, MESSAGE_WRITE_BATCH_SIZE)) {
    const feishuMsgIds = batch.map((message) => message.feishuMsgId);
    const result = await prisma.$transaction(async (tx) => {
      const existingBefore = await tx.message.findMany({
        where: { feishuMsgId: { in: feishuMsgIds } },
        select: { feishuMsgId: true },
      });
      const created = await tx.message.createMany({
        data: batch.map((message) => ({
          channelId,
          feishuMsgId: message.feishuMsgId,
          content: message.content,
          images: message.images,
          createdAt: message.createdAt,
          ingestedAt: message.ingestedAt,
        })),
        skipDuplicates: true,
      });
      const rows = await tx.message.findMany({
        where: { feishuMsgId: { in: feishuMsgIds } },
        select: { id: true, feishuMsgId: true, content: true },
      });
      const existingIds = new Set(existingBefore.map((row) => row.feishuMsgId));
      await enqueueIngestClassificationTasks(
        tx,
        classificationContext,
        rows.filter((row) => !existingIds.has(row.feishuMsgId)).map((row) => row.id),
        "ingest",
      );
      return { existingIds, created, rows };
    }, ingestTransactionOptions());

    newCount += result.created.count;
    for (const row of result.rows) {
      idByFeishuMsgId.set(row.feishuMsgId, row.id);
      messageById.set(row.id, { id: row.id, content: row.content });
      if (result.existingIds.has(row.feishuMsgId)) {
        skippedFeishuMsgIds.push(row.feishuMsgId);
      } else {
        createdFeishuMsgIds.push(row.feishuMsgId);
      }
    }
  }

  return {
    newCount,
    createdFeishuMsgIds,
    skippedFeishuMsgIds,
    idByFeishuMsgId,
    messageById,
  };
}

async function findUnclassifiedMessageIds(
  channelId: string,
  messageIds: readonly string[],
  signalContextVersion: number,
): Promise<string[]> {
  const missing: string[] = [];
  const uniqueIds = [...new Set(messageIds)];
  for (const batch of chunkItems(uniqueIds, MESSAGE_WRITE_BATCH_SIZE)) {
    const [tasks, decisions] = await Promise.all([
      prisma.signalClassificationTask.findMany({
        where: {
          channelId,
          sourceTable: "Message",
          sourceId: { in: batch },
          ruleVersion: SIGNAL_RULE_VERSION,
          signalContextVersion,
        },
        select: { sourceId: true },
      }),
      prisma.signalClassification.findMany({
        where: {
          channelId,
          sourceTable: "Message",
          sourceId: { in: batch },
          ruleVersion: SIGNAL_RULE_VERSION,
          signalContextVersion,
        },
        select: { sourceId: true },
      }),
    ]);
    const covered = new Set([...tasks, ...decisions].map((row) => row.sourceId));
    missing.push(...batch.filter((id) => !covered.has(id)));
  }
  return missing;
}

/**
 * Content changes are derived from the row as it exists inside the running
 * transaction, never from a value cached by an earlier transaction. The
 * optimistic `content = previousContent` guard keeps a concurrent writer from
 * being overwritten, and the retry re-reads the row so a lost race recomputes
 * the new content instead of silently dropping the write.
 */
export async function updateMessageContents(
  tx: IngestTransactionClient,
  changes: Array<{ id: string; transform: MessageContentTransform }>,
  messageById: Map<string, IngestMessageState>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<Array<{ id: string; content: string }>> {
  const updatedRows: Array<{ id: string; content: string }> = [];
  const pending = new Map(changes.map((change) => [change.id, change]));

  for (let attempt = 0; attempt < CONTENT_UPDATE_MAX_ATTEMPTS && pending.size > 0; attempt += 1) {
    for (const idBatch of chunkItems([...pending.keys()], CONTENT_UPDATE_BATCH_SIZE)) {
      const currentRows = await tx.message.findMany({
        where: { id: { in: idBatch } },
        select: { id: true, content: true },
      });
      const values: Prisma.Sql[] = [];
      for (const row of currentRows) {
        const change = pending.get(row.id);
        if (!change) continue;
        const nextContent = change.transform(row.content);
        if (nextContent === null || nextContent === row.content) {
          pending.delete(row.id);
          messageById.set(row.id, row);
          continue;
        }
        values.push(Prisma.sql`(
          ${row.id}::text,
          ${row.content}::text,
          ${nextContent}::text
        )`);
      }
      if (values.length === 0) continue;

      const rows = await tx.$queryRaw<Array<{ id: string; content: string }>>(Prisma.sql`
        UPDATE "Message" AS message
        SET content = replacement.content
        FROM (VALUES ${Prisma.join(values)}) AS replacement(id, "previousContent", content)
        WHERE message.id = replacement.id
          AND message.content = replacement."previousContent"
        RETURNING message.id, message.content
      `);
      for (const row of rows) {
        pending.delete(row.id);
        messageById.set(row.id, row);
        updatedRows.push(row);
      }
    }
  }

  await enqueueIngestClassificationTasks(
    tx,
    classificationContext,
    updatedRows.map((row) => row.id),
    "content_changed",
  );
  return updatedRows;
}

async function appendOcrTextsToMessages(
  tx: IngestTransactionClient,
  messageById: Map<string, IngestMessageState>,
  textsByMessageId: Map<string, string[]>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<Array<{ id: string; content: string }>> {
  const updatedRows: Array<{ id: string; content: string }> = [];
  const messageIds = [...textsByMessageId.keys()];

  for (const batch of chunkItems(messageIds, MESSAGE_WRITE_BATCH_SIZE)) {
    const missingIds = batch.filter((id) => !messageById.has(id));
    if (missingIds.length > 0) {
      const rows = await tx.message.findMany({
        where: { id: { in: missingIds } },
        select: { id: true, content: true },
      });
      for (const row of rows) messageById.set(row.id, row);
    }

    const changes: Array<{ id: string; transform: MessageContentTransform }> = [];
    for (const messageId of batch) {
      if (!messageById.has(messageId)) continue;
      const texts = textsByMessageId.get(messageId) ?? [];
      changes.push({
        id: messageId,
        transform: (currentContent: string) => {
          const nextContent = appendUniqueOcrText(currentContent, texts);
          return nextContent === normalizeHtmlWhitespace(currentContent) ? null : nextContent;
        },
      });
    }
    updatedRows.push(...await updateMessageContents(tx, changes, messageById, classificationContext));
  }

  return updatedRows;
}

async function cleanupTerminalFailurePlaceholders(
  messages: ParsedIngestMessage[],
  idByFeishuMsgId: Map<string, string>,
  messageById: Map<string, IngestMessageState>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<{ updatedMessageCount: number; messageIds: string[] }> {
  const candidateIds = messages
    .filter((message) => message.imageEntries.some(
      (image) => image.ocrStatus !== "pending" && image.ocrStatus !== "success",
    ))
    .map((message) => idByFeishuMsgId.get(message.feishuMsgId))
    .filter((id): id is string => Boolean(id));
  let updatedMessageCount = 0;
  const messageIds: string[] = [];

  for (const batch of chunkItems([...new Set(candidateIds)], MESSAGE_WRITE_BATCH_SIZE)) {
    const result = await prisma.$transaction(async (tx) => {
      const rows = await tx.message.findMany({
        where: { id: { in: batch } },
        select: { id: true, content: true },
      });
      const changes = rows.map((row) => ({
        id: row.id,
        transform: (currentContent: string) => terminalFailureContentUpdate(currentContent, true),
      }));
      const updated = await updateMessageContents(tx, changes, messageById, classificationContext);
      return { updated, count: updated.length };
    }, ingestTransactionOptions());

    updatedMessageCount += result.count;
    messageIds.push(...result.updated.map((row) => row.id));
  }

  return { updatedMessageCount, messageIds };
}

function dedupeImageRows(imageRows: ImageRow[]): ImageRow[] {
  const byMessageImage = new Map<string, ImageRow>();
  for (const row of imageRows) {
    const key = `${row.messageId}\n${row.imageKey}`;
    if (!byMessageImage.has(key)) byMessageImage.set(key, row);
  }
  return [...byMessageImage.values()];
}

async function upsertImageBatch(
  imageRows: ImageRow[],
  messageById: Map<string, IngestMessageState>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<ImageContentUpdateResult> {
  return prisma.$transaction(async (tx) => {
    await tx.messageImage.createMany({
      data: imageRows.map((row) => ({
        messageId: row.messageId,
        imageKey: row.imageKey,
        ocrText: row.ocrText,
        ocrStatus: row.ocrStatus,
      })),
      skipDuplicates: true,
    });

    const currentRows = await tx.messageImage.findMany({
      where: {
        OR: imageRows.map((row) => ({
          messageId: row.messageId,
          imageKey: row.imageKey,
        })),
      },
      select: { messageId: true, imageKey: true, ocrStatus: true, ocrText: true },
    });
    const currentByMessageImage = new Map(
      currentRows.map((row) => [`${row.messageId}\n${row.imageKey}`, row]),
    );
    const updateGroups = new Map<string, {
      data: { ocrText?: string | null; ocrStatus: string };
      pairs: Array<{ messageId: string; imageKey: string }>;
    }>();

    const appliedRows: ImageRow[] = [];
    for (const row of imageRows) {
      const existing = currentByMessageImage.get(`${row.messageId}\n${row.imageKey}`);
      if (!existing || !shouldApplyImageStatusUpdate(existing.ocrStatus, row.ocrStatus, existing.ocrText)) {
        continue;
      }
      const data = row.ocrStatus === "success"
        ? { ocrText: row.ocrText, ocrStatus: "success" }
        : { ocrStatus: row.ocrStatus };
      const key = `${data.ocrStatus}\n${data.ocrText ?? ""}`;
      const group = updateGroups.get(key);
      const pair = { messageId: row.messageId, imageKey: row.imageKey };
      if (group) group.pairs.push(pair);
      else updateGroups.set(key, { data, pairs: [pair] });
      if (row.ocrStatus === "success") appliedRows.push(row);
    }

    let updatedImageCount = 0;
    for (const group of updateGroups.values()) {
      const updated = await tx.messageImage.updateMany({
        where: {
          OR: group.pairs.map((pair) => ({
            messageId: pair.messageId,
            imageKey: pair.imageKey,
          })),
        },
        data: group.data,
      });
      updatedImageCount += updated.count;
    }

    const textsByMessageId = groupOcrTextsByMessageId(appliedRows);
    const changed = await appendOcrTextsToMessages(tx, messageById, textsByMessageId, classificationContext);
    return {
      updatedImageCount,
      updatedMessageCount: changed.length,
      changedMessageIds: changed.map((row) => row.id),
    };
  }, ingestTransactionOptions());
}

async function resolveDesiredImageStates(imageRows: ImageRow[]): Promise<DesiredImageState[]> {
  const imageKeys = [...new Set(imageRows.map((row) => row.imageKey))];
  if (imageKeys.length === 0) return [];

  const existingSuccess = new Map<string, string>();
  const existingDeleted = new Set<string>();
  for (const keyBatch of chunkItems(imageKeys, IMAGE_KEY_QUERY_BATCH_SIZE)) {
    // One row per image key, not one row per message.
    //
    // An image key is not unique: the image that 176438 messages carry
    // (a picture that is forwarded from channel to channel) has one row per
    // message, and the plain lookup read all of them - 177788 rows for a
    // single ingest, which took minutes and filled the memory of the
    // application until the kernel killed it. What the caller needs is the
    // text of the key, so the query asks for one row per key.
    const [existingSuccessRows, existingDeletedRows] = await Promise.all([
      prisma.$queryRaw<Array<{ imageKey: string; ocrText: string | null }>>`
        SELECT keys.key AS "imageKey", found."ocrText"
        FROM unnest(${keyBatch}::text[]) AS keys(key)
        LEFT JOIN LATERAL (
          SELECT image."ocrText"
          FROM "MessageImage" AS image
          WHERE image."imageKey" = keys.key
            AND image."ocrStatus" = 'success'
            AND image."ocrText" IS NOT NULL
          LIMIT 1
        ) AS found ON true
      `,
      prisma.$queryRaw<Array<{ imageKey: string }>>`
        SELECT DISTINCT "imageKey"
        FROM "MessageImage"
        WHERE "imageKey" = ANY(${keyBatch}::text[])
          AND "ocrStatus" = 'resource_deleted'
      `,
    ]);
    for (const row of existingSuccessRows) {
      const text = row.ocrText?.trim();
      if (text && !existingSuccess.has(row.imageKey)) existingSuccess.set(row.imageKey, text);
    }
    for (const row of existingDeletedRows) existingDeleted.add(row.imageKey);
  }

  const incomingSuccess = new Map<string, string>();
  const incomingDeleted = new Set<string>();
  for (const row of imageRows) {
    const text = row.ocrText?.trim();
    if (row.ocrStatus === "success" && text && !incomingSuccess.has(row.imageKey)) {
      incomingSuccess.set(row.imageKey, text);
    }
    if (row.ocrStatus === "resource_deleted") incomingDeleted.add(row.imageKey);
  }

  const states: DesiredImageState[] = [];
  for (const imageKey of imageKeys) {
    const successText = incomingSuccess.get(imageKey) ?? existingSuccess.get(imageKey);
    if (successText) {
      states.push({ imageKey, ocrText: successText, ocrStatus: "success" });
      continue;
    }
    if (incomingDeleted.has(imageKey) || existingDeleted.has(imageKey)) {
      states.push({ imageKey, ocrText: null, ocrStatus: "resource_deleted" });
    }
  }
  return states;
}

function imagePropagationCandidateWhere(state: DesiredImageState) {
  if (state.ocrStatus === "success") {
    // Only the rows that are still waiting for a text. The rows whose
    // resource is gone keep that state: the text is stale for them.
    return {
      imageKey: state.imageKey,
      OR: [
        { ocrStatus: { notIn: ["success", "resource_deleted"] } },
        { ocrStatus: "success", ocrText: null },
        { ocrStatus: "success", ocrText: "" },
      ],
    };
  }
  return {
    imageKey: state.imageKey,
    ocrStatus: { notIn: ["success", "resource_deleted"] },
  };
}

async function propagateDesiredImageStates(
  states: DesiredImageState[],
  messageById: Map<string, IngestMessageState>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<ImageContentUpdateResult> {
  let updatedImageCount = 0;
  let updatedMessageCount = 0;
  const changedMessageIds = new Set<string>();

  for (const stateBatch of chunkItems(states, IMAGE_PROPAGATION_STATE_BATCH_SIZE)) {
    const stateByImageKey = new Map(stateBatch.map((state) => [state.imageKey, state]));
    while (true) {
      const result = await prisma.$transaction(async (tx) => {
        const rows = await tx.messageImage.findMany({
          where: { OR: stateBatch.map(imagePropagationCandidateWhere) },
          select: { id: true, messageId: true, imageKey: true },
          orderBy: { id: "asc" },
          take: IMAGE_SIBLING_PAGE_SIZE,
        });
        if (rows.length === 0) {
          return { processedRows: 0, updatedImages: 0, changed: [] as Array<{ id: string }> };
        }

        const idsByImageKey = new Map<string, string[]>();
        for (const row of rows) {
          if (!stateByImageKey.has(row.imageKey)) continue;
          const ids = idsByImageKey.get(row.imageKey) ?? [];
          ids.push(row.id);
          idsByImageKey.set(row.imageKey, ids);
        }

        let updatedImages = 0;
        for (const [imageKey, ids] of idsByImageKey) {
          const state = stateByImageKey.get(imageKey);
          if (!state) continue;
          const updated = await tx.messageImage.updateMany({
            where: { id: { in: ids } },
            data: state.ocrStatus === "success"
              ? { ocrStatus: "success", ocrText: state.ocrText }
              : { ocrStatus: "resource_deleted" },
          });
          updatedImages += updated.count;
        }

        const textsByMessageId = new Map<string, string[]>();
        for (const row of rows) {
          const state = stateByImageKey.get(row.imageKey);
          if (!state || state.ocrStatus !== "success" || !state.ocrText) continue;
          const texts = textsByMessageId.get(row.messageId) ?? [];
          if (!texts.includes(state.ocrText)) texts.push(state.ocrText);
          textsByMessageId.set(row.messageId, texts);
        }
        const changed = await appendOcrTextsToMessages(tx, messageById, textsByMessageId, classificationContext);
        return { processedRows: rows.length, updatedImages, changed };
      }, ingestTransactionOptions());

      if (result.processedRows === 0) break;
      updatedImageCount += result.updatedImages;
      updatedMessageCount += result.changed.length;
      for (const row of result.changed) changedMessageIds.add(row.id);
      if (result.processedRows < IMAGE_SIBLING_PAGE_SIZE) break;
    }
  }

  return {
    updatedImageCount,
    updatedMessageCount,
    changedMessageIds: [...changedMessageIds],
  };
}

async function processImageRows(
  imageRows: ImageRow[],
  messageById: Map<string, IngestMessageState>,
  classificationContext: ClassificationEnqueueContext | null,
): Promise<ImageContentUpdateResult> {
  let updatedImageCount = 0;
  let updatedMessageCount = 0;
  const changedMessageIds = new Set<string>();
  const uniqueImageRows = dedupeImageRows(imageRows);

  for (const batch of chunkItems(uniqueImageRows, IMAGE_ROW_BATCH_SIZE)) {
    const direct = await upsertImageBatch(batch, messageById, classificationContext);
    updatedImageCount += direct.updatedImageCount;
    updatedMessageCount += direct.updatedMessageCount;
    for (const id of direct.changedMessageIds) changedMessageIds.add(id);
  }

  const propagated = await propagateDesiredImageStates(
    await resolveDesiredImageStates(uniqueImageRows),
    messageById,
    classificationContext,
  );
  updatedImageCount += propagated.updatedImageCount;
  updatedMessageCount += propagated.updatedMessageCount;
  for (const id of propagated.changedMessageIds) changedMessageIds.add(id);

  return {
    updatedImageCount,
    updatedMessageCount,
    changedMessageIds: [...changedMessageIds],
  };
}

export async function ingestChannelMessages(
  channelId: string,
  messages: IngestMessage[],
): Promise<IngestProcessResult> {
  const { cleanedCount, uniqueMessages } = prepareIngestMessages(messages);

  if (uniqueMessages.length === 0) {
    return {
      newCount: 0,
      skipCount: messages.length,
      updatedImageCount: 0,
      updatedMessageCount: 0,
      cleanedCount,
      total: messages.length,
      linkCandidates: 0,
      linksCreated: 0,
      linksExisting: 0,
      createdMessageIds: [],
      skippedMessageIds: [],
    };
  }

  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { signalContextVersion: true, isActive: true, isListed: true, category: true },
  });
  if (!channel) throw new Error(`channel ${channelId} does not exist`);

  const classificationContext: ClassificationEnqueueContext | null = isSignalClassificationChannel(channel)
    ? { channelId, signalContextVersion: channel.signalContextVersion }
    : null;
  const persisted = await persistIngestMessages(channelId, uniqueMessages, classificationContext);
  const imageRows = buildImageRows(uniqueMessages, persisted.idByFeishuMsgId);
  const linkCandidates = buildLinkCandidates(uniqueMessages, persisted.idByFeishuMsgId);
  const terminal = await cleanupTerminalFailurePlaceholders(
    uniqueMessages,
    persisted.idByFeishuMsgId,
    persisted.messageById,
    classificationContext,
  );
  const imageResult = await processImageRows(
    imageRows,
    persisted.messageById,
    classificationContext,
  );

  let linksCreated = 0;
  let linksExisting = 0;
  for (const batch of chunkItems(linkCandidates, LINK_WRITE_BATCH_SIZE)) {
    const result = await prisma.$transaction(
      (tx) => insertNewLinks(tx, batch),
      ingestTransactionOptions(),
    );
    linksCreated += result.linksCreated;
    linksExisting += result.linksExisting;
  }

  if (classificationContext) {
    // Created messages and content-changing OCR/terminal updates already queued
    // their tasks in the same short transaction. This read is only a backfill
    // for rows committed by older code or interrupted before they had an
    // outbox row, so a retry cannot leave a message permanently unclassified.
    const reportedMessageIds = uniqueMessages
      .map((message) => persisted.idByFeishuMsgId.get(message.feishuMsgId))
      .filter((id): id is string => Boolean(id));
    const recoveredMessageIds = await findUnclassifiedMessageIds(
      channelId,
      reportedMessageIds,
      channel.signalContextVersion,
    );
    await enqueueIngestClassificationTasks(
      prisma,
      classificationContext,
      recoveredMessageIds,
      "ingest",
    );
  }

  return {
    newCount: persisted.newCount,
    skipCount: messages.length - persisted.newCount,
    updatedImageCount: imageResult.updatedImageCount,
    updatedMessageCount: terminal.updatedMessageCount + imageResult.updatedMessageCount,
    cleanedCount,
    total: messages.length,
    linkCandidates: linkCandidates.length,
    linksCreated,
    linksExisting,
    createdMessageIds: persisted.createdFeishuMsgIds,
    skippedMessageIds: persisted.skippedFeishuMsgIds,
  };
}

function buildImageRows(
  messages: ParsedIngestMessage[],
  idByFeishuMsgId: Map<string, string>,
): ImageRow[] {
  return messages.flatMap((msg) => {
    const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
    if (!messageId) return [];
    return msg.imageEntries.map((entry) => ({
      feishuMsgId: msg.feishuMsgId,
      messageId,
      imageKey: entry.imageKey,
      ocrText: entry.ocrText || null,
      ocrStatus: entry.ocrStatus,
    }));
  });
}

function buildLinkCandidates(
  messages: ParsedIngestMessage[],
  idByFeishuMsgId: Map<string, string>,
): LinkCandidate[] {
  return messages.flatMap((msg) => {
    const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
    if (!messageId) return [];
    return msg.linkEntries.map((entry) => ({
      messageId,
      url: entry.url,
      urlType: entry.urlType,
      extractedText: entry.extractedText,
      fetchStatus: entry.fetchStatus,
      fetchedAt: entry.fetchStatus === "success" ? new Date() : null,
      errorMessage: entry.errorMessage,
    }));
  });
}

function groupOcrTextsByMessageId(imageRows: ImageRow[]): Map<string, string[]> {
  const ocrTextsByMessageId = new Map<string, string[]>();
  for (const row of imageRows) {
    const text = row.ocrText?.trim();
    if (!text) continue;
    const existing = ocrTextsByMessageId.get(row.messageId) ?? [];
    if (!existing.includes(text)) existing.push(text);
    ocrTextsByMessageId.set(row.messageId, existing);
  }
  return ocrTextsByMessageId;
}

async function insertNewLinks(
  tx: IngestTransactionClient,
  linkCandidates: LinkCandidate[],
): Promise<{ linksCreated: number; linksExisting: number }> {
  const existingLinks = await tx.messageLink.findMany({
    where: {
      OR: linkCandidates.map((link) => ({
        messageId: link.messageId,
        url: link.url,
      })),
    },
    select: { messageId: true, url: true },
  });
  const existingKeys = new Set(existingLinks.map((link) => `${link.messageId}\n${link.url}`));
  const linkRows = linkCandidates.filter((link) => !existingKeys.has(`${link.messageId}\n${link.url}`));
  if (linkRows.length > 0) {
    await tx.messageLink.createMany({ data: linkRows, skipDuplicates: true });
  }
  return {
    linksCreated: linkRows.length,
    linksExisting: existingLinks.length,
  };
}
