import { prisma } from "@/lib/db";
import { cleanLinkUrl } from "@/lib/ingest-payload";
import { dedupeResearchItems } from "@/lib/research-dedupe";

const HOT_LOOKBACK_DAYS = 7;
const MAX_QUERY_LENGTH = 40;
const HOT_LIMIT = 80;
const HISTORY_LIMIT = 120;

export interface ResearchSearchItem {
  id: string;
  source: "hot" | "history";
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  content: string;
  createdAt: string;
  links: {
    id: string;
    url: string;
    urlType: string;
    fetchStatus: string;
  }[];
}

export interface ResearchSearchResult {
  query: string;
  mode: "hot" | "history";
  lookbackDays: number | null;
  count: number;
  items: ResearchSearchItem[];
}

export function normalizeResearchQuery(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

function parseLinksJson(value: string | null): ResearchSearchItem["links"] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => ({
        id: String(item.id ?? item.url ?? ""),
        url: cleanLinkUrl(String(item.url ?? "")),
        urlType: String(item.urlType ?? "other"),
        fetchStatus: String(item.fetchStatus ?? ""),
      }))
      .filter((item) => item.url);
  } catch {
    return [];
  }
}

function clipSnippet(value: string, max = 360): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function findQuerySnippet(value: string | null | undefined, query: string): string | null {
  if (!value) return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  const index = normalized.toLowerCase().indexOf(query.toLowerCase());
  if (index < 0) return null;
  const start = Math.max(0, index - 120);
  return clipSnippet(normalized.slice(start), 360);
}

function appendMatchedSnippet(content: string, query: string, snippets: (string | null)[]): string {
  if (content.toLowerCase().includes(query.toLowerCase())) return content;
  const snippet = snippets.find(Boolean);
  return snippet ? `${content}\n\n命中资料摘录：${snippet}` : content;
}

function jsonTextSnippet(value: string | null, query: string): string | null {
  return findQuerySnippet(value, query);
}

export async function searchResearchHot(query: string): Promise<ResearchSearchResult> {
  const q = normalizeResearchQuery(query);
  if (!q) {
    return { query: q, mode: "hot", lookbackDays: HOT_LOOKBACK_DAYS, count: 0, items: [] };
  }

  const start = new Date(Date.now() - HOT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const rows = await prisma.message.findMany({
    where: {
      createdAt: { gte: start },
      channel: { isActive: true, category: "research" },
      OR: [
        { content: { contains: q, mode: "insensitive" } },
        { imagesList: { some: { ocrText: { contains: q, mode: "insensitive" } } } },
        { links: { some: { extractedText: { contains: q, mode: "insensitive" } } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: HOT_LIMIT,
    select: {
      id: true,
      channelId: true,
      content: true,
      createdAt: true,
      channel: { select: { name: true, icon: true } },
      links: {
        select: {
          id: true,
          url: true,
          urlType: true,
          fetchStatus: true,
          extractedText: true,
        },
      },
      imagesList: {
        select: {
          ocrText: true,
        },
      },
    },
  });

  const items = dedupeResearchItems(rows.map((row) => ({
    id: row.id,
    source: "hot" as const,
    channelId: row.channelId,
    channelName: row.channel.name,
    channelIcon: row.channel.icon,
    content: appendMatchedSnippet(row.content, q, [
      ...row.links.map((link) => findQuerySnippet(link.extractedText, q)),
      ...row.imagesList.map((image) => findQuerySnippet(image.ocrText, q)),
    ]),
    createdAt: row.createdAt.toISOString(),
    links: row.links.map(({ extractedText, ...link }) => link),
  })));

  return { query: q, mode: "hot", lookbackDays: HOT_LOOKBACK_DAYS, count: items.length, items };
}

export async function searchResearchHistory(query: string): Promise<ResearchSearchResult> {
  const q = normalizeResearchQuery(query);
  if (!q) {
    return { query: q, mode: "history", lookbackDays: null, count: 0, items: [] };
  }

  const like = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const rows = await prisma.$queryRaw<
    {
      id: string;
      originalMessageId: string;
      channelId: string;
      channelName: string;
      channelIcon: string | null;
      content: string;
      messageCreatedAt: Date;
      linksJson: string | null;
      imagesJson: string | null;
      artifactsJson: string | null;
    }[]
  >`
    SELECT
      id,
      "originalMessageId",
      "channelId",
      "channelName",
      "channelIcon",
      content,
      "messageCreatedAt",
      "linksJson",
      "imagesJson",
      "artifactsJson"
    FROM "MessageHistory"
    WHERE content ILIKE ${like}
       OR "linksJson" ILIKE ${like}
       OR "artifactsJson" ILIKE ${like}
       OR "imagesJson" ILIKE ${like}
    ORDER BY "messageCreatedAt" DESC
    LIMIT ${HISTORY_LIMIT}
  `;

  const items = dedupeResearchItems(rows.map((row) => ({
    id: row.originalMessageId || row.id,
    source: "history" as const,
    channelId: row.channelId,
    channelName: row.channelName,
    channelIcon: row.channelIcon,
    content: appendMatchedSnippet(row.content, q, [
      jsonTextSnippet(row.linksJson, q),
      jsonTextSnippet(row.imagesJson, q),
      jsonTextSnippet(row.artifactsJson, q),
    ]),
    createdAt: row.messageCreatedAt.toISOString(),
    links: parseLinksJson(row.linksJson),
  })));

  return { query: q, mode: "history", lookbackDays: null, count: items.length, items };
}
