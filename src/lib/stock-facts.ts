import crypto from "crypto";
import { prisma } from "@/lib/db";
import type { ResearchFactCategory, ResearchFactStatus } from "@/lib/research-dossier";
import type { ResearchSearchItem } from "@/lib/research-search";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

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

const CATEGORY_RULES: { category: ResearchFactCategory; title: string; keywords: string[] }[] = [
  { category: "catalyst", title: "催化与事件", keywords: ["催化", "订单", "中标", "发布", "落地", "并购", "扩产", "新品", "签约"] },
  { category: "performance", title: "业绩与经营", keywords: ["业绩", "利润", "收入", "毛利", "同比", "环比", "出货", "产能"] },
  { category: "industry", title: "产业链与景气", keywords: ["产业链", "供需", "库存", "景气", "价格", "替代", "算力", "渗透率"] },
  { category: "institution", title: "机构调研与卖方观点", keywords: ["调研", "纪要", "机构", "卖方", "研报", "深度", "会议"] },
  { category: "risk", title: "风险与分歧", keywords: ["风险", "减持", "监管", "下滑", "压力", "不及预期", "竞争"] },
  { category: "refutation", title: "证伪与澄清", keywords: ["辟谣", "澄清", "否认", "取消", "未获", "未确认", "未达成"] },
];

function normalizeText(text: string): string {
  return normalizeHtmlWhitespace(text).replace(/\r/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function clip(text: string, max = 220): string {
  const normalized = normalizeText(text);
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function includesAny(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => text.includes(keyword));
}

function matchedTags(text: string, keywords: string[]): string[] {
  return keywords.filter((keyword) => text.includes(keyword)).slice(0, 4);
}

function inferStatus(text: string): ResearchFactStatus {
  if (includesAny(text, ["辟谣", "澄清", "否认", "取消", "未确认"])) return "invalidated";
  if (includesAny(text, ["风险", "减持", "监管", "下滑", "压力", "不及预期"])) return "risk";
  if (includesAny(text, ["验证", "确认", "公告", "落地", "兑现", "已获", "签约"])) return "verified";
  return "watching";
}

function splitSegments(text: string): string[] {
  return normalizeText(text)
    .split(/[\n。；;!?！？]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function pickSnippet(item: ResearchSearchItem, query: string, keywords: string[]): string {
  const segments = splitSegments(item.content);
  const matched =
    segments.find((segment) => segment.includes(query) && includesAny(segment, keywords)) ??
    segments.find((segment) => segment.includes(query)) ??
    segments.find((segment) => includesAny(segment, keywords)) ??
    segments[0] ??
    item.content;
  return clip(matched);
}

function normalizeFactIdentityText(text: string): string {
  return normalizeText(text)
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g, "")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, "")
    .replace(/\s+/g, "")
    .slice(0, 120);
}

function buildFactIdentityHash(input: {
  stockName: string;
  category: ResearchFactCategory;
  title: string;
  summary: string;
}): string {
  return crypto
    .createHash("sha1")
    .update(
      JSON.stringify({
        stockName: normalizeText(input.stockName),
        category: input.category,
        title: input.title,
        summary: normalizeFactIdentityText(input.summary),
      }),
    )
    .digest("hex");
}

function buildSourceKey(item: ResearchSearchItem, category: ResearchFactCategory): string {
  return `${item.id}:${category}`;
}

export function inferStockFacts(stockName: string, items: ResearchSearchItem[]) {
  const query = normalizeText(stockName);
  const facts: StockFactSeed[] = [];

  for (const item of items) {
    const text = normalizeText(item.content);
    const matchedRules = CATEGORY_RULES.filter((rule) => includesAny(text, rule.keywords));

    if (matchedRules.length === 0) {
      const category: ResearchFactCategory = "source";
      const status = inferStatus(text);
      facts.push({
        id: buildSourceKey(item, category),
        category,
        status,
        title: "原始线索",
        summary: pickSnippet(item, query, [query]),
        tags: query ? [query] : [],
        item,
        sourceHash: buildFactIdentityHash({
          stockName,
          category,
          title: "原始线索",
          summary: pickSnippet(item, query, [query]),
        }),
      });
      continue;
    }

    for (const rule of matchedRules) {
      const status = inferStatus(text);
      const summary = pickSnippet(item, query, rule.keywords);
      facts.push({
        id: buildSourceKey(item, rule.category),
        category: rule.category,
        status,
        title: rule.title,
        summary,
        tags: matchedTags(text, rule.keywords),
        item,
        sourceHash: buildFactIdentityHash({
          stockName,
          category: rule.category,
          title: rule.title,
          summary,
        }),
      });
    }
  }

  return facts.sort((a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime());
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
    const identity = buildFactIdentityHash({
      stockName: row.stockName,
      category,
      title: row.title,
      summary: row.summary,
    });
    const evidence = row.evidence.map((item) => ({
      ...item,
      messageCreatedAt: item.messageCreatedAt.toISOString(),
    }));
    const existing = byIdentity.get(identity);
    if (!existing) {
      byIdentity.set(identity, {
        ...row,
        category,
        status,
        tags: parseTags(row.tags),
        firstSeenAt: row.firstSeenAt.toISOString(),
        latestSeenAt: row.latestSeenAt.toISOString(),
        evidence,
      });
      continue;
    }

    const evidenceByKey = new Map(
      existing.evidence.map((item) => [`${item.source}:${item.sourceKey}`, item]),
    );
    for (const item of evidence) {
      evidenceByKey.set(`${item.source}:${item.sourceKey}`, item);
    }
    existing.firstSeenAt = new Date(existing.firstSeenAt) <= row.firstSeenAt
      ? existing.firstSeenAt
      : row.firstSeenAt.toISOString();
    existing.latestSeenAt = new Date(existing.latestSeenAt) >= row.latestSeenAt
      ? existing.latestSeenAt
      : row.latestSeenAt.toISOString();
    existing.evidence = Array.from(evidenceByKey.values()).sort(
      (a, b) => new Date(b.messageCreatedAt).getTime() - new Date(a.messageCreatedAt).getTime(),
    );
  }

  return Array.from(byIdentity.values()).sort(
    (a, b) => new Date(b.latestSeenAt).getTime() - new Date(a.latestSeenAt).getTime(),
  );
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
