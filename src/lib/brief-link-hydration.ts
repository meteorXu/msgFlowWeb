import { inflateRawSync } from "node:zlib";
import { prisma } from "@/lib/db";
import type { BriefLink } from "@/lib/brief-types";

const LINK_FETCH_TEXT_LIMIT = 50_000;
const DOCX_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const YOUDAO_PASSWORD_HINTS = ["请输入密码", "提取码", "请输入提取码", "密码不正确"];

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function htmlToText(html: string): string {
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, "\n")
    .replace(/<style[\s\S]*?<\/style>/gi, "\n")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "\n")
    .replace(/<(br|p|div|section|article|h[1-6]|li|tr|table)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(`${title}\n${cleaned}`)
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isMeaninglessYoudaoShell(text: string): boolean {
  const compact = text.replace(/\s+/g, "");
  return compact === "有道云笔记" || compact.length < 20;
}

function extractYoudaoShareId(url: string): string {
  const parsed = new URL(url);
  return parsed.searchParams.get("id") ?? "";
}

function randomUnloginId(): string {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function collectYoudaoTextNodes(value: unknown, out: string[] = []): string[] {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) collectYoudaoTextNodes(item, out);
    return out;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj["8"] === "string") out.push(obj["8"]);
  for (const item of Object.values(obj)) collectYoudaoTextNodes(item, out);
  return out;
}

async function fetchYoudaoJsonText(shareId: string): Promise<{ text: string | null; error: string | null }> {
  const unloginId = randomUnloginId();
  const referer = `https://share.note.youdao.com/share/?id=${encodeURIComponent(shareId)}&type=note`;
  const headers = {
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    referer,
  };

  const metaUrl =
    `https://share.note.youdao.com/yws/api/personal/share?method=get&shareKey=${encodeURIComponent(shareId)}` +
    `&unloginId=${encodeURIComponent(unloginId)}`;
  const metaRes = await fetch(metaUrl, { headers });
  if (!metaRes.ok) return { text: null, error: `meta_http_${metaRes.status}` };
  const meta = await metaRes.json() as {
    fileMeta?: { title?: string };
    entry?: { summary?: string; name?: string };
  };

  const noteUrl =
    `https://share.note.youdao.com/yws/api/note/${encodeURIComponent(shareId)}` +
    `?sev=j1&editorType=1&editorVersion=new-json-editor&unloginId=${encodeURIComponent(unloginId)}`;
  const noteRes = await fetch(noteUrl, { headers });
  if (!noteRes.ok) {
    const fallback = [meta.fileMeta?.title, meta.entry?.summary].filter(Boolean).join("\n");
    return fallback ? { text: fallback, error: null } : { text: null, error: `note_http_${noteRes.status}` };
  }
  const note = await noteRes.json() as { tl?: string; content?: string };
  let contentText = "";
  if (typeof note.content === "string" && note.content.trim()) {
    try {
      const contentJson = JSON.parse(note.content);
      contentText = collectYoudaoTextNodes(contentJson).join("\n");
    } catch {
      contentText = note.content;
    }
  }
  const text = [note.tl, meta.fileMeta?.title, contentText || meta.entry?.summary]
    .filter(Boolean)
    .join("\n")
    .slice(0, LINK_FETCH_TEXT_LIMIT)
    .trim();
  return text ? { text, error: null } : { text: null, error: "empty_note_json" };
}

async function fetchYoudaoText(url: string): Promise<{ text: string | null; status: string; error: string | null }> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
    });
    clearTimeout(timeout);
    if (!res.ok) return { text: null, status: "failed", error: `http_${res.status}` };
    const shareId = extractYoudaoShareId(res.url);
    if (shareId) {
      const note = await fetchYoudaoJsonText(shareId);
      if (note.text) return { text: note.text, status: "success", error: null };
      if (note.error) return { text: null, status: "failed", error: note.error };
    }
    const html = await res.text();
    if (YOUDAO_PASSWORD_HINTS.some((hint) => html.slice(0, 8000).includes(hint))) {
      return { text: null, status: "needs_password", error: "needs_password" };
    }
    const text = htmlToText(html).slice(0, LINK_FETCH_TEXT_LIMIT);
    if (!text || isMeaninglessYoudaoShell(text)) {
      return { text: null, status: "failed", error: "empty_or_shell_text" };
    }
    return { text, status: "success", error: null };
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return { text: null, status: "failed", error: message };
  }
}

function readUInt16(buffer: Buffer, offset: number): number {
  return buffer.readUInt16LE(offset);
}

function readUInt32(buffer: Buffer, offset: number): number {
  return buffer.readUInt32LE(offset);
}

function findEndOfCentralDirectory(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (readUInt32(buffer, offset) === 0x06054b50) return offset;
  }
  return -1;
}

function extractZipEntry(buffer: Buffer, entryName: string): Buffer | null {
  const eocdOffset = findEndOfCentralDirectory(buffer);
  if (eocdOffset < 0) return null;
  const entryCount = readUInt16(buffer, eocdOffset + 10);
  let centralOffset = readUInt32(buffer, eocdOffset + 16);

  for (let index = 0; index < entryCount; index += 1) {
    if (readUInt32(buffer, centralOffset) !== 0x02014b50) return null;
    const method = readUInt16(buffer, centralOffset + 10);
    const compressedSize = readUInt32(buffer, centralOffset + 20);
    const fileNameLength = readUInt16(buffer, centralOffset + 28);
    const extraLength = readUInt16(buffer, centralOffset + 30);
    const commentLength = readUInt16(buffer, centralOffset + 32);
    const localHeaderOffset = readUInt32(buffer, centralOffset + 42);
    const name = buffer.toString("utf8", centralOffset + 46, centralOffset + 46 + fileNameLength);

    if (name === entryName) {
      if (readUInt32(buffer, localHeaderOffset) !== 0x04034b50) return null;
      const localNameLength = readUInt16(buffer, localHeaderOffset + 26);
      const localExtraLength = readUInt16(buffer, localHeaderOffset + 28);
      const dataOffset = localHeaderOffset + 30 + localNameLength + localExtraLength;
      const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize);
      if (method === 0) return compressed;
      if (method === 8) return inflateRawSync(compressed);
      return null;
    }

    centralOffset += 46 + fileNameLength + extraLength + commentLength;
  }
  return null;
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function docxXmlToText(xml: string): string {
  return xml
    .split(/<\/w:p>/g)
    .map((paragraph) =>
      (paragraph.match(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g) ?? [])
        .map((node) => decodeXmlEntities(node.replace(/^<w:t\b[^>]*>/, "").replace(/<\/w:t>$/, "")))
        .join("")
        .replace(/<w:tab\/>/g, "\t")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function fetchDocxText(url: string): Promise<{ text: string | null; status: string; error: string | null }> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18_000);
    const res = await fetch(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      },
    });
    clearTimeout(timeout);
    if (!res.ok) return { text: null, status: "failed", error: `http_${res.status}` };
    const contentLength = Number(res.headers.get("content-length") ?? 0);
    if (contentLength > DOCX_MAX_RESPONSE_BYTES) {
      return { text: null, status: "failed", error: `too_large_${contentLength}` };
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > DOCX_MAX_RESPONSE_BYTES) {
      return { text: null, status: "failed", error: `too_large_${buffer.length}` };
    }
    const documentXml = extractZipEntry(buffer, "word/document.xml");
    if (!documentXml) return { text: null, status: "failed", error: "docx_document_xml_missing" };
    const text = docxXmlToText(documentXml.toString("utf8")).slice(0, LINK_FETCH_TEXT_LIMIT);
    if (!text) return { text: null, status: "failed", error: "empty_docx_text" };
    return { text, status: "success", error: null };
  } catch (error) {
    const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    return { text: null, status: "failed", error: message };
  }
}

export async function hydrateLinks(links: BriefLink[]): Promise<BriefLink[]> {
  const hydrated: BriefLink[] = [];
  for (const link of links) {
    const shouldFetch =
      (link.urlType === "youdao" || link.urlType === "docx") &&
      (!link.extractedText || link.fetchStatus === "skipped" || link.fetchStatus === "failed");
    if (!shouldFetch) {
      hydrated.push(link);
      continue;
    }

    const fetched = link.urlType === "docx" ? await fetchDocxText(link.url) : await fetchYoudaoText(link.url);
    const next = {
      ...link,
      extractedText: fetched.text,
      fetchStatus: fetched.status,
      errorMessage: fetched.error,
    };
    hydrated.push(next);
    try {
      await prisma.messageLink.update({
        where: { id: link.id },
        data: {
          extractedText: fetched.text,
          fetchStatus: fetched.status,
          fetchedAt: fetched.status === "success" ? new Date() : null,
          errorMessage: fetched.error,
        },
      });
    } catch {
      // Best-effort cache backfill; generation can still use the fetched text.
    }
  }
  return hydrated;
}
