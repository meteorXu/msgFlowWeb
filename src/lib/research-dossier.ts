import type { ResearchSearchItem } from "@/lib/research-search";
import {
  normalizeResearchText as normalizeText,
} from "@/lib/research-fact-utils";
import {
  buildCanonicalResearchFact,
  categoryLabel,
  dedupeCanonicalResearchFacts,
  statusLabel,
  type ResearchFactCategory,
  type ResearchFactStatus,
} from "@/lib/research-fact-model";

export { categoryLabel, statusLabel, type ResearchFactCategory, type ResearchFactStatus } from "@/lib/research-fact-model";

export interface ResearchFact {
  id: string;
  category: ResearchFactCategory;
  status: ResearchFactStatus;
  title: string;
  snippet: string;
  tags: string[];
  item: ResearchSearchItem;
}

export interface ResearchChannelStat {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  count: number;
  latestAt: string;
}

export interface ResearchDossier {
  query: string;
  evidenceCount: number;
  hotCount: number;
  historyCount: number;
  linkCount: number;
  latestAt: string | null;
  channelStats: ResearchChannelStat[];
  categoryCounts: Record<ResearchFactCategory, number>;
  statusCounts: Record<ResearchFactStatus, number>;
  facts: ResearchFact[];
}

function createEmptyCategoryCounts(): Record<ResearchFactCategory, number> {
  return {
    catalyst: 0,
    performance: 0,
    industry: 0,
    institution: 0,
    risk: 0,
    refutation: 0,
    source: 0,
  };
}

function createEmptyStatusCounts(): Record<ResearchFactStatus, number> {
  return {
    watching: 0,
    verified: 0,
    risk: 0,
    invalidated: 0,
  };
}

export function buildResearchDossier(query: string, items: ResearchSearchItem[]): ResearchDossier {
  const normalizedQuery = normalizeText(query);
  const sortedFacts = dedupeCanonicalResearchFacts(
    items.map((item) => buildCanonicalResearchFact(normalizedQuery, item)),
  ).map((fact): ResearchFact => ({
    id: fact.id,
    category: fact.category,
    status: fact.status,
    title: fact.title,
    snippet: fact.summary,
    tags: fact.tags,
    item: fact.item,
  }));
  const categoryCounts = createEmptyCategoryCounts();
  const statusCounts = createEmptyStatusCounts();
  const channelMap = new Map<string, ResearchChannelStat>();

  for (const fact of sortedFacts) {
    categoryCounts[fact.category] += 1;
    statusCounts[fact.status] += 1;
  }

  for (const item of items) {
    const existing = channelMap.get(item.channelId);
    if (!existing) {
      channelMap.set(item.channelId, {
        channelId: item.channelId,
        channelName: item.channelName,
        channelIcon: item.channelIcon,
        count: 1,
        latestAt: item.createdAt,
      });
      continue;
    }
    existing.count += 1;
    if (new Date(item.createdAt).getTime() > new Date(existing.latestAt).getTime()) {
      existing.latestAt = item.createdAt;
    }
  }

  const sortedItems = [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return {
    query: normalizedQuery,
    evidenceCount: items.length,
    hotCount: items.filter((item) => item.source === "hot").length,
    historyCount: items.filter((item) => item.source === "history").length,
    linkCount: items.reduce((sum, item) => sum + item.links.length, 0),
    latestAt: sortedItems[0]?.createdAt ?? null,
    channelStats: Array.from(channelMap.values()).sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return new Date(b.latestAt).getTime() - new Date(a.latestAt).getTime();
    }),
    categoryCounts,
    statusCounts,
    facts: sortedFacts,
  };
}
