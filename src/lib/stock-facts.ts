import { prisma } from "@/lib/db";
import {
  buildCanonicalResearchFact,
  buildResearchFactDisplayHash,
  buildSourceKey,
  canonicalFactText,
  compareResearchFactPriority,
  type ResearchFactCategory,
  type ResearchFactStatus,
} from "@/lib/research-fact-model";
import type { ResearchSearchItem } from "@/lib/research-search";

export interface PersistedStockFactEvidence {
  source: string;
  sourceKey: string;
  messageId: string | null;
  originalMessageId: string | null;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  messageCreatedAt: string;
  snippet: string;
  linksJson: string | null;
}

export interface PersistedStockFact {
  id: string;
  stockName: string;
  category: ResearchFactCategory;
  status: ResearchFactStatus;
  title: string;
  summary: string;
  tags: string[];
  firstSeenAt: string;
  latestSeenAt: string;
  sourceHash: string;
  evidence: PersistedStockFactEvidence[];
}

interface StockFactSeed {
  id: string;
  category: ResearchFactCategory;
  status: ResearchFactStatus;
  title: string;
  summary: string;
  tags: string[];
  item: ResearchSearchItem;
  sourceHash: string;
}

export function inferStockFacts(stockName: string, items: ResearchSearchItem[]) {
  return items
    .map((item) => {
      const fact = buildCanonicalResearchFact(stockName, item);
      return {
        id: buildSourceKey(item, fact.category),
        category: fact.category,
        status: fact.status,
        title: fact.title,
        summary: fact.summary,
        tags: fact.tags,
        item,
        sourceHash: fact.sourceHash,
      };
    })
    .sort((a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime());
}

export async function persistStockFacts(stockName: string, items: ResearchSearchItem[]) {
  const facts = inferStockFacts(stockName, items);
  if (facts.length === 0) return [];

  const saved = await prisma.$transaction(async (tx) => {
    const output = [];

    for (const fact of facts) {
      const firstSeenAt = new Date(fact.item.createdAt);
      const messageId = fact.item.source === "hot" ? fact.item.id : null;
      const originalMessageId = fact.item.id;

      const stockFact = await tx.stockFact.upsert({
        where: { sourceHash: fact.sourceHash },
        update: {
          status: fact.status,
          title: fact.title,
          summary: fact.summary,
          tags: fact.tags.length ? JSON.stringify(fact.tags) : null,
          latestSeenAt: firstSeenAt,
        },
        create: {
          stockName,
          category: fact.category,
          status: fact.status,
          title: fact.title,
          summary: fact.summary,
          tags: fact.tags.length ? JSON.stringify(fact.tags) : null,
          firstSeenAt,
          latestSeenAt: firstSeenAt,
          sourceHash: fact.sourceHash,
        },
      });

      const existingEvidence = await tx.stockFactEvidence.findUnique({
        where: { stockFactId_sourceKey: { stockFactId: stockFact.id, sourceKey: fact.id } },
        select: { id: true },
      });

      if (!existingEvidence) {
        await tx.stockFactEvidence.create({
          data: {
            stockFactId: stockFact.id,
            source: fact.item.source,
            sourceKey: fact.id,
            messageId,
            originalMessageId,
            channelId: fact.item.channelId,
            channelName: fact.item.channelName,
            channelIcon: fact.item.channelIcon,
            messageCreatedAt: firstSeenAt,
            snippet: fact.summary,
            linksJson: fact.item.links.length ? JSON.stringify(fact.item.links) : null,
          },
        });
      }

      output.push(stockFact);
    }

    return output;
  });

  return saved;
}

export async function readStockFacts(stockName: string): Promise<PersistedStockFact[]> {
  const rows = await prisma.stockFact.findMany({
    where: { stockName },
    orderBy: [{ latestSeenAt: "desc" }, { createdAt: "desc" }],
    include: {
      evidence: {
        orderBy: { messageCreatedAt: "desc" },
      },
    },
  });

  const byIdentity = new Map<string, PersistedStockFact>();
  for (const row of rows) {
    const category = row.category as ResearchFactCategory;
    const status = row.status as ResearchFactStatus;
    const identity = buildResearchFactDisplayHash({
      stockName: row.stockName,
      summary: row.summary,
    });
    const evidence = row.evidence.map((item) => ({
      ...item,
      messageCreatedAt: item.messageCreatedAt.toISOString(),
    }));
    const next: PersistedStockFact = {
      id: row.id,
      stockName: row.stockName,
      category,
      status,
      title: row.title,
      summary: row.summary,
      tags: parseTags(row.tags),
      firstSeenAt: row.firstSeenAt.toISOString(),
      latestSeenAt: row.latestSeenAt.toISOString(),
      sourceHash: row.sourceHash,
      evidence,
    };
    const existing = byIdentity.get(identity);
    if (!existing) {
      byIdentity.set(identity, next);
      continue;
    }

    byIdentity.set(identity, mergePersistedStockFacts(existing, next));
  }

  return Array.from(byIdentity.values()).sort(
    (a, b) => new Date(b.latestSeenAt).getTime() - new Date(a.latestSeenAt).getTime(),
  );
}

function mergePersistedStockFacts(
  existing: PersistedStockFact,
  next: PersistedStockFact,
): PersistedStockFact {
  const preferred = compareResearchFactPriority(next, existing) < 0 ? next : existing;
  const firstSeenAt = new Date(existing.firstSeenAt) <= new Date(next.firstSeenAt)
    ? existing.firstSeenAt
    : next.firstSeenAt;
  const latestSeenAt = new Date(existing.latestSeenAt) >= new Date(next.latestSeenAt)
    ? existing.latestSeenAt
    : next.latestSeenAt;

  return {
    ...preferred,
    tags: mergeTags(existing.tags, next.tags),
    firstSeenAt,
    latestSeenAt,
    evidence: mergeEvidence(existing.evidence, next.evidence),
  };
}

function mergeTags(a: string[], b: string[]): string[] {
  return Array.from(new Set([...a, ...b].filter(Boolean))).slice(0, 8);
}

function mergeEvidence(
  a: PersistedStockFactEvidence[],
  b: PersistedStockFactEvidence[],
): PersistedStockFactEvidence[] {
  const byKey = new Map<string, PersistedStockFactEvidence>();
  for (const item of [...a, ...b]) {
    const key = evidenceDedupeKey(item);
    const existing = byKey.get(key);
    if (!existing || new Date(item.messageCreatedAt).getTime() > new Date(existing.messageCreatedAt).getTime()) {
      byKey.set(key, item);
    }
  }
  return Array.from(byKey.values()).sort(
    (left, right) => new Date(right.messageCreatedAt).getTime() - new Date(left.messageCreatedAt).getTime(),
  );
}

function evidenceDedupeKey(item: PersistedStockFactEvidence): string {
  const sourceKey = item.sourceKey.replace(/:(catalyst|performance|industry|institution|risk|refutation|source)$/u, "");
  const sourceId = item.originalMessageId ?? item.messageId ?? sourceKey;
  return `${item.source}:${sourceId}:${canonicalFactText(item.snippet, 160)}`;
}

function parseTags(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}
