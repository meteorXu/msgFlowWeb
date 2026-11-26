export type ImageEntry = {
  imageKey: string;
  ocrText: string;
  ocrStatus: "success" | "failed" | "pending" | "resource_deleted" | "resource_permission_failed";
};

export type LinkEntry = {
  url: string;
  urlType: string;
  extractedText: string | null;
  fetchStatus: string;
  errorMessage: string | null;
};

export interface IngestMessage {
  feishuMsgId?: string;
  content?: string;
  images?: string | (string | Partial<ImageEntry>)[];
  links?: string | string[] | Partial<LinkEntry>[];
  createdAt?: string;
  /** 抓取侧调用 /api/ingest 的时刻(ISO)。用于取「获取该消息时的最新价」。 */
  ingestedAt?: string;
}

export interface IngestRequest {
  channelId: string;
  messages: IngestMessage[];
}

export type IngestPayloadParseResult =
  | { ok: true; value: IngestRequest }
  | {
      ok: false;
      error: "invalid_payload";
      details: {
        hasChannelId: boolean;
        messagesIsArray: boolean;
      };
    };

export const INGEST_CONTRACT_VERSION = 1;

export function parseIngestRequest(payload: unknown): IngestPayloadParseResult {
  const input = payload as { channelId?: unknown; messages?: unknown };
  const channelId = typeof input?.channelId === "string" ? input.channelId.trim() : "";
  const messages = input?.messages;
  if (!channelId || !Array.isArray(messages)) {
    return {
      ok: false,
      error: "invalid_payload",
      details: {
        hasChannelId: Boolean(channelId),
        messagesIsArray: Array.isArray(messages),
      },
    };
  }
  return { ok: true, value: { channelId, messages: messages as IngestMessage[] } };
}

function normalizeIngestText(value: unknown): string {
  return String(value ?? "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#160;/gi, " ")
    .replace(/&#x[aA]0;/g, " ")
    .replace(/\u00a0/g, " ")
    .trim();
}

export function hasIngestMessagePayload(msg: IngestMessage): boolean {
  return (
    normalizeIngestText(msg.content).length > 0 ||
    parseImageEntries(msg.images).length > 0 ||
    parseLinkEntries(msg.links).length > 0
  );
}

function isImageObject(value: unknown): value is Partial<ImageEntry> & { imageKey: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "imageKey" in value &&
    typeof (value as { imageKey?: unknown }).imageKey === "string"
  );
}

export function parseImageEntries(images: IngestMessage["images"]): ImageEntry[] {
  const imageEntries: ImageEntry[] = [];
  const appendStringKey = (imageKey: string) => {
    if (imageKey) {
      imageEntries.push({ imageKey, ocrText: "", ocrStatus: "pending" });
    }
  };

  if (typeof images === "string" && images.length > 0) {
    try {
      const parsed = JSON.parse(images);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string") {
            appendStringKey(item);
          } else if (isImageObject(item)) {
            const status = item.ocrStatus;
            imageEntries.push({
              imageKey: item.imageKey,
              ocrText: item.ocrText || "",
              ocrStatus: status === "success" || status === "failed" || status === "resource_deleted" || status === "resource_permission_failed" ? status : "pending",
            });
          }
        }
      }
    } catch {
      return imageEntries;
    }
  } else if (Array.isArray(images)) {
    for (const item of images) {
      if (typeof item === "string") {
        appendStringKey(item);
      } else if (isImageObject(item)) {
        const status = item.ocrStatus;
        imageEntries.push({
          imageKey: item.imageKey,
          ocrText: item.ocrText || "",
          ocrStatus: status === "success" || status === "failed" || status === "resource_deleted" || status === "resource_permission_failed" ? status : "pending",
        });
      }
    }
  }

  return imageEntries;
}

function isLinkObject(value: unknown): value is Partial<LinkEntry> & { url: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "url" in value &&
    typeof (value as { url?: unknown }).url === "string"
  );
}

function normalizeUrlType(url: string, value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim().slice(0, 32);
  const lower = url.toLowerCase();
  if (lower.includes("share.note.youdao.com")) return "youdao";
  if (lower.includes(".docx") || lower.endsWith(".docx")) return "docx";
  return "other";
}

function normalizeFetchStatus(value: unknown): string {
  const status = typeof value === "string" ? value.trim() : "";
  return status || "skipped";
}

const TRAILING_URL_PUNCTUATION_RE = /[),.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u300b\u3011\u201d\u2019]+$/;
const ATTACHMENT_META_SUFFIX_RE = /[,，](?:fileName|filename|name|objectName|downloadName|attname)\s*=.*$/i;

export function cleanLinkUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(ATTACHMENT_META_SUFFIX_RE, "")
    .replace(/&amp;/gi, "&")
    .replace(TRAILING_URL_PUNCTUATION_RE, "");
}

function appendLink(linkEntries: LinkEntry[], rawUrl: string, input?: Partial<LinkEntry>) {
  const url = cleanLinkUrl(rawUrl);
  if (!url || !/^https?:\/\//i.test(url)) return;
  if (linkEntries.some((entry) => entry.url === url)) return;
  linkEntries.push({
    url,
    urlType: normalizeUrlType(url, input?.urlType),
    extractedText: typeof input?.extractedText === "string" ? input.extractedText : null,
    fetchStatus: normalizeFetchStatus(input?.fetchStatus),
    errorMessage: typeof input?.errorMessage === "string" ? input.errorMessage : null,
  });
}

export function parseLinkEntries(links: IngestMessage["links"]): LinkEntry[] {
  const linkEntries: LinkEntry[] = [];
  const appendUnknown = (value: unknown) => {
    if (typeof value === "string") {
      appendLink(linkEntries, value);
    } else if (isLinkObject(value)) {
      appendLink(linkEntries, value.url, value);
    }
  };

  if (typeof links === "string" && links.length > 0) {
    try {
      const parsed = JSON.parse(links);
      if (Array.isArray(parsed)) {
        for (const item of parsed) appendUnknown(item);
      } else {
        appendUnknown(parsed);
      }
    } catch {
      appendLink(linkEntries, links);
    }
  } else if (Array.isArray(links)) {
    for (const item of links) appendUnknown(item);
  }

  return linkEntries;
}
