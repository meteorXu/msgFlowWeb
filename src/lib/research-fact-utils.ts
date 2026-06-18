import type { ResearchSearchItem } from "@/lib/research-search";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

export function normalizeResearchText(text: string): string {
  return normalizeHtmlWhitespace(text)
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function includesAnyKeyword(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => text.includes(keyword));
}

export function splitResearchSegments(text: string): string[] {
  return normalizeResearchText(text)
    .split(/[\n\u3002\uff1b;!?\uff01\uff1f]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function clipResearchText(text: string, max = 180): string {
  const normalized = normalizeResearchText(text);
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

export function matchedResearchTags(text: string, keywords: string[]): string[] {
  return keywords.filter((keyword) => text.includes(keyword)).slice(0, 4);
}

export function pickResearchSnippet(
  item: ResearchSearchItem,
  query: string,
  keywords: string[],
  max = 180,
): string {
  const segments = splitResearchSegments(item.content);
  const matched =
    segments.find((segment) => segment.includes(query) && includesAnyKeyword(segment, keywords)) ??
    segments.find((segment) => segment.includes(query)) ??
    segments.find((segment) => includesAnyKeyword(segment, keywords)) ??
    segments[0] ??
    item.content;
  return clipResearchText(matched, max);
}
