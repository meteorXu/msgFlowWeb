import type { ResearchSearchResult } from "@/lib/research-search";

export function formatResearchTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatResearchShortTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function clipText(text: string, max = 260): string {
  const normalized = text.trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

export async function fetchResearchSearch(
  query: string,
  scope: "hot" | "history",
): Promise<ResearchSearchResult> {
  const res = await fetch(
    `/api/research/search?q=${encodeURIComponent(query)}&scope=${scope}`,
    { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

export function parseResearchLinksJson(
  value: string | null,
): { id: string; url: string; urlType: string; fetchStatus: string }[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed)
      ? parsed.map((item) => ({
          id: String(item.id ?? item.url ?? ""),
          url: String(item.url ?? ""),
          urlType: String(item.urlType ?? "other"),
          fetchStatus: String(item.fetchStatus ?? ""),
        }))
      : [];
  } catch {
    return [];
  }
}
