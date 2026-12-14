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
import { enqueueSignalClassificationTask } from "@/lib/signal-ledger-catchup";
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

/**
 * 抓取侧上报的 ingestedAt。容忍空值/坏值：解析不了就记 null，
 * 不能因为一个坏时间戳把整条消息的入库搞崩。
 */
export function parseIngestedAt(value: unknown): Date | null {
  if (!value) return null;
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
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
        createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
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

export async function ingestChannelMessages(
  channelId: string,
  messages: IngestMessage[],
): Promise<IngestProcessResult> {
  const { cleanedCount, uniqueMessages } = prepareIngestMessages(messages);

  const emptyResult = {
    newCount: 0,
    updatedImageCount: 0,
    updatedMessageCount: 0,
    linkCandidates: 0,
    linksCreated: 0,
    linksExisting: 0,
    createdMessageIds: [],
    skippedMessageIds: uniqueMessages.map((msg) => msg.feishuMsgId),
  };

  const ingestResult = uniqueMessages.length === 0
    ? emptyResult
    : await prisma.$transaction(async (tx) => {
        const existingBefore = await tx.message.findMany({
          where: { feishuMsgId: { in: uniqueMessages.map((msg) => msg.feishuMsgId) } },
          select: { feishuMsgId: true },
        });
        const existingIds = new Set(existingBefore.map((row) => row.feishuMsgId));
        const createdMessageIds = uniqueMessages
          .map((msg) => msg.feishuMsgId)
          .filter((id) => !existingIds.has(id));
        const created = await tx.message.createMany({
          data: uniqueMessages.map((msg) => ({
            channelId,
            feishuMsgId: msg.feishuMsgId,
            content: msg.content,
            images: msg.images,
            createdAt: msg.createdAt,
            ingestedAt: msg.ingestedAt,
          })),
          skipDuplicates: true,
        });

        const rows = await tx.message.findMany({
          where: { feishuMsgId: { in: uniqueMessages.map((msg) => msg.feishuMsgId) } },
          select: { id: true, feishuMsgId: true, content: true },
        });
        const idByFeishuMsgId = new Map(rows.map((row) => [row.feishuMsgId, row.id]));
        const messageById = new Map(rows.map((row) => [row.id, row]));
        const imageRows = buildImageRows(uniqueMessages, idByFeishuMsgId);
        const linkCandidates = buildLinkCandidates(uniqueMessages, idByFeishuMsgId);

        let terminalContentUpdates = 0;
        const terminalFailureMessageIds: string[] = [];
        for (const msg of uniqueMessages) {
          if (!msg.imageEntries.some((image) => image.ocrStatus !== "pending" && image.ocrStatus !== "success")) continue;
          const messageId = idByFeishuMsgId.get(msg.feishuMsgId);
          const message = messageId ? messageById.get(messageId) : undefined;
          if (!messageId || !message) continue;
          const nextContent = terminalFailureContentUpdate(message.content, true);
          if (nextContent === null) continue;
          const updated = await tx.message.updateMany({
            where: { id: messageId, content: message.content },
            data: { content: nextContent },
          });
          if (updated.count > 0) {
            message.content = nextContent;
            terminalContentUpdates += updated.count;
            terminalFailureMessageIds.push(messageId);
          }
        }

        const imageResult = imageRows.length > 0
          ? await upsertImageRows(tx, imageRows, messageById)
          : {
              updatedImageCount: 0,
              updatedMessageCount: 0,
              changedMessageIds: [],
              terminalFailureMessageIds: [],
            };
        const linkResult = linkCandidates.length > 0
          ? await insertNewLinks(tx, linkCandidates)
          : { linksCreated: 0, linksExisting: 0 };

        const channel = await tx.channel.findUnique({
          where: { id: channelId },
          select: { signalContextVersion: true, isActive: true, isListed: true, category: true },
        });
        if (!channel) throw new Error(`channel ${channelId} does not exist`);
        const newlyCreatedMessageIds = new Set(
          createdMessageIds
            .map((feishuMsgId) => idByFeishuMsgId.get(feishuMsgId))
            .filter((id): id is string => Boolean(id)),
        );
        const dirtyMessageIds = new Set<string>([
          ...newlyCreatedMessageIds,
          ...imageResult.changedMessageIds,
          ...imageResult.terminalFailureMessageIds,
          ...terminalFailureMessageIds,
        ].filter((id): id is string => Boolean(id)));
        if (isSignalClassificationChannel(channel)) {
          for (const messageId of dirtyMessageIds) {
            await enqueueSignalClassificationTask(tx, {
              sourceTable: "Message",
              sourceId: messageId,
              channelId,
              signalContextVersion: channel.signalContextVersion,
              reason: newlyCreatedMessageIds.has(messageId) ? "ingest" : "content_changed",
            });
          }
        }

        return {
          newCount: created.count,
          updatedImageCount: imageResult.updatedImageCount,
          updatedMessageCount: imageResult.updatedMessageCount + terminalContentUpdates,
          linkCandidates: linkCandidates.length,
          linksCreated: linkResult.linksCreated,
          linksExisting: linkResult.linksExisting,
          createdMessageIds,
          skippedMessageIds: uniqueMessages
            .map((msg) => msg.feishuMsgId)
            .filter((id) => existingIds.has(id)),
        };
      }, {
        maxWait: resolveIngestTransactionTimeoutMs(process.env.INGEST_TRANSACTION_MAX_WAIT_MS),
        timeout: resolveIngestTransactionTimeoutMs(process.env.INGEST_TRANSACTION_TIMEOUT_MS),
      });

  return {
    ...ingestResult,
    cleanedCount,
    skipCount: messages.length - ingestResult.newCount,
    total: messages.length,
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

async function upsertImageRows(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  imageRows: ImageRow[],
  messageById: Map<string, { id: string; content: string }>,
): Promise<{
  updatedImageCount: number;
  updatedMessageCount: number;
  changedMessageIds: string[];
  terminalFailureMessageIds: string[];
}> {
  await tx.messageImage.createMany({
    data: imageRows.map((row) => ({
      messageId: row.messageId,
      imageKey: row.imageKey,
      ocrText: row.ocrText,
      ocrStatus: row.ocrStatus,
    })),
    skipDuplicates: true,
  });

  const existingRows = await tx.messageImage.findMany({
    where: { imageKey: { in: imageRows.map((row) => row.imageKey) } },
    select: { messageId: true, imageKey: true, ocrStatus: true, ocrText: true },
  });
  const existingByMessageImage = new Map(
    existingRows.map((row) => [`${row.messageId}:${row.imageKey}`, row]),
  );
  let updatedImageCount = 0;
  let updatedMessageCount = 0;

  const successfulImageRows = imageRows.filter(
    (row) => row.ocrStatus === "success" && typeof row.ocrText === "string" && row.ocrText.length > 0,
  );
  for (const row of imageRows) {
    const existing = existingByMessageImage.get(`${row.messageId}:${row.imageKey}`);
    if (!existing || !shouldApplyImageStatusUpdate(existing.ocrStatus, row.ocrStatus, existing.ocrText)) {
      continue;
    }
    const data = row.ocrStatus === "success"
      ? { ocrText: row.ocrText, ocrStatus: "success" }
      : { ocrStatus: row.ocrStatus };
    const updated = await tx.messageImage.updateMany({
      where: { messageId: row.messageId, imageKey: row.imageKey },
      data,
    });
    updatedImageCount += updated.count;
  }

  // 同一张图被多条消息引用时，把已识别出的文字补给其它消息。
  const propagation = planImageOcrPropagation(imageRows, existingRows);
  const propagationGroups = new Map<string, {
    imageKey: string;
    messageIds: string[];
    ocrText: string | null;
    ocrStatus: ImageOcrPropagation["ocrStatus"];
  }>();
  for (const item of propagation) {
    const key = `${item.imageKey}\n${item.ocrStatus}\n${item.ocrText ?? ""}`;
    const group = propagationGroups.get(key);
    if (group) group.messageIds.push(item.messageId);
    else {
      propagationGroups.set(key, {
        imageKey: item.imageKey,
        messageIds: [item.messageId],
        ocrText: item.ocrText ?? null,
        ocrStatus: item.ocrStatus,
      });
    }
  }
  for (const item of propagationGroups.values()) {
    const data = item.ocrStatus === "success"
      ? { ocrText: item.ocrText, ocrStatus: "success" }
      : { ocrStatus: item.ocrStatus };
    for (let offset = 0; offset < item.messageIds.length; offset += 500) {
      const updated = await tx.messageImage.updateMany({
        where: {
          messageId: { in: item.messageIds.slice(offset, offset + 500) },
          imageKey: item.imageKey,
          ocrStatus: { not: "success" },
        },
        data,
      });
      updatedImageCount += updated.count;
    }
  }

  const ocrTextsByMessageId = groupOcrTextsByMessageId(successfulImageRows);
  for (const item of propagation) {
    if (item.ocrStatus !== "success" || !item.ocrText) continue;
    const texts = ocrTextsByMessageId.get(item.messageId) ?? [];
    if (!texts.includes(item.ocrText)) texts.push(item.ocrText);
    ocrTextsByMessageId.set(item.messageId, texts);
  }

  // 被补给文字的消息未必在本次上报里 —— 需要把它们的正文也取出来补上。
  const missingMessageIds = [...ocrTextsByMessageId.keys()].filter((id) => !messageById.has(id));
  if (missingMessageIds.length > 0) {
    const missing = await tx.message.findMany({
      where: { id: { in: missingMessageIds } },
      select: { id: true, content: true },
    });
    for (const row of missing) messageById.set(row.id, row);
  }

  const changedMessages: Array<{ id: string; previousContent: string; content: string }> = [];
  for (const [messageId, texts] of ocrTextsByMessageId) {
    const message = messageById.get(messageId);
    if (!message) continue;
    const nextContent = appendUniqueOcrText(message.content, texts);
    if (nextContent === normalizeHtmlWhitespace(message.content)) continue;
    changedMessages.push({
      id: messageId,
      previousContent: message.content,
      content: nextContent,
    });
  }
  for (let offset = 0; offset < changedMessages.length; offset += 500) {
    const chunk = changedMessages.slice(offset, offset + 500);
    const values = Prisma.join(
      chunk.map((message) => Prisma.sql`(
        ${message.id}::text,
        ${message.previousContent}::text,
        ${message.content}::text
      )`),
    );
    const updated = await tx.$executeRaw(Prisma.sql`
      UPDATE "Message" AS message
      SET content = replacement.content
      FROM (VALUES ${values}) AS replacement(id, "previousContent", content)
      WHERE message.id = replacement.id
        AND message.content = replacement."previousContent"
    `);
    updatedMessageCount += updated;
  }

  return {
    updatedImageCount,
    updatedMessageCount,
    changedMessageIds: changedMessages.map((message) => message.id),
    terminalFailureMessageIds: [],
  };
}

function groupOcrTextsByMessageId(imageRows: ImageRow[]): Map<string, string[]> {
  const ocrTextsByMessageId = new Map<string, string[]>();
  for (const row of imageRows) {
    const text = row.ocrText?.trim();
    if (!text) continue;
    const existing = ocrTextsByMessageId.get(row.messageId) ?? [];
    existing.push(text);
    ocrTextsByMessageId.set(row.messageId, existing);
  }
  return ocrTextsByMessageId;
}

async function insertNewLinks(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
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
