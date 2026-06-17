import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

export interface DedupeResearchItem {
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

function normalizeFingerprintText(value: string): string {
  return normalizeHtmlWhitespace(value)
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, "")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, "")
    .replace(/[【】\[\]（）()《》<>“”"'`~!！?？,，.。:：;；、|｜\s]/g, "")
    .toLowerCase()
    .slice(0, 260);
}

function contentFingerprint(item: DedupeResearchItem): string {
  const normalized = normalizeFingerprintText(item.content);
  if (normalized.length >= 24) return normalized;
  const firstLink = item.links[0]?.url ?? "";
  return `${normalized}:${firstLink}`;
}

function mergeLinks(a: DedupeResearchItem["links"], b: DedupeResearchItem["links"]) {
  const byUrl = new Map<string, DedupeResearchItem["links"][number]>();
  for (const link of [...a, ...b]) {
    if (!link.url) continue;
    byUrl.set(link.url, link);
  }
  return Array.from(byUrl.values());
}

function preferredItem(a: DedupeResearchItem, b: DedupeResearchItem): DedupeResearchItem {
  if (a.source !== b.source) return a.source === "hot" ? a : b;
  return new Date(a.createdAt).getTime() >= new Date(b.createdAt).getTime() ? a : b;
}

export function dedupeResearchItems<T extends DedupeResearchItem>(items: T[]): T[] {
  const byFingerprint = new Map<string, T>();

  for (const item of items) {
    const key = contentFingerprint(item);
    const existing = byFingerprint.get(key);
    if (!existing) {
      byFingerprint.set(key, { ...item, links: mergeLinks([], item.links) });
      continue;
    }

    const preferred = preferredItem(existing, item) as T;
    byFingerprint.set(key, {
      ...preferred,
      links: mergeLinks(existing.links, item.links),
    });
  }

  return Array.from(byFingerprint.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}
