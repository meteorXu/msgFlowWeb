import type { ResearchSearchItem } from "@/lib/research-search";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

export type ResearchFactStatus = "watching" | "verified" | "risk" | "invalidated";

export type ResearchFactCategory =
  | "catalyst"
  | "performance"
  | "industry"
  | "institution"
  | "risk"
  | "refutation"
  | "source";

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

const CATEGORY_RULES: {
  category: ResearchFactCategory;
  title: string;
  keywords: string[];
}[] = [
  {
    category: "catalyst",
    title: "催化与事件",
    keywords: ["催化", "订单", "中标", "涨价", "新品", "发布", "落地", "并购", "重组", "扩产", "供货", "客户"],
  },
  {
    category: "performance",
    title: "业绩与经营",
    keywords: ["业绩", "利润", "收入", "毛利", "指引", "同比", "环比", "出货", "产能", "排产"],
  },
  {
    category: "industry",
    title: "产业链与景气",
    keywords: ["产业链", "供需", "库存", "景气", "价格", "出口", "进口", "替代", "算力", "周期", "渗透率"],
  },
  {
    category: "institution",
    title: "机构调研与卖方观点",
    keywords: ["调研", "纪要", "机构", "卖方", "券商", "路演", "专家", "电话会", "会议", "深度"],
  },
  {
    category: "risk",
    title: "风险与分歧",
    keywords: ["风险", "减持", "亏损", "监管", "下滑", "下降", "不及预期", "跌价", "压力", "竞争"],
  },
  {
    category: "refutation",
    title: "证伪与澄清",
    keywords: ["证伪", "辟谣", "澄清", "不属实", "否认", "取消", "暂停", "未获", "未确认"],
  },
];

const STATUS_RULES: { status: ResearchFactStatus; keywords: string[] }[] = [
  { status: "invalidated", keywords: ["证伪", "辟谣", "澄清", "不属实", "否认", "取消", "暂停", "未确认"] },
  { status: "risk", keywords: ["风险", "减持", "亏损", "监管", "下滑", "下降", "不及预期", "跌价", "压力"] },
  { status: "verified", keywords: ["验证", "确认", "公告", "落地", "兑现", "实锤", "已获", "签约", "中标"] },
];

const CATEGORY_PRIORITY: Record<ResearchFactCategory, number> = {
  refutation: 0,
  risk: 1,
  performance: 2,
  institution: 3,
  catalyst: 4,
  industry: 5,
  source: 6,
};

export function categoryLabel(category: ResearchFactCategory): string {
  return CATEGORY_RULES.find((rule) => rule.category === category)?.title ?? "原始线索";
}

export function statusLabel(status: ResearchFactStatus): string {
  switch (status) {
    case "verified":
      return "已验证";
    case "risk":
      return "风险敞口";
    case "invalidated":
      return "存在反证";
    default:
      return "待跟踪";
  }
}

function normalizeText(text: string): string {
  return normalizeHtmlWhitespace(text)
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function includesAny(text: string, keywords: string[]): boolean {
  return keywords.some((keyword) => text.includes(keyword));
}

function splitSegments(text: string): string[] {
  return normalizeText(text)
    .split(/[\n。；;!?！？]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function clip(text: string, max = 180): string {
  const normalized = normalizeText(text);
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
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

function inferStatus(text: string): ResearchFactStatus {
  for (const rule of STATUS_RULES) {
    if (includesAny(text, rule.keywords)) return rule.status;
  }
  return "watching";
}

function matchedTags(text: string, keywords: string[]): string[] {
  return keywords.filter((keyword) => text.includes(keyword)).slice(0, 4);
}

function normalizeFactKeyText(text: string): string {
  return normalizeText(text)
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/g, "")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, "")
    .replace(/[【】\[\]（）()《》<>“”"'`~!！?？,，.。:：;；、|｜\s]/g, "")
    .toLowerCase()
    .slice(0, 180);
}

function pickPrimaryRule(text: string): (typeof CATEGORY_RULES)[number] | null {
  const matchedRules = CATEGORY_RULES.filter((rule) => includesAny(text, rule.keywords));
  return matchedRules.sort((a, b) => CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category])[0] ?? null;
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
  const facts: ResearchFact[] = [];

  for (const item of items) {
    const text = normalizeText(item.content);
    const primaryRule = pickPrimaryRule(text);

    if (!primaryRule) {
      facts.push({
        id: `${item.source}:${item.id}:source`,
        category: "source",
        status: inferStatus(text),
        title: "原始线索",
        snippet: pickSnippet(item, normalizedQuery, [normalizedQuery]),
        tags: normalizedQuery ? [normalizedQuery] : [],
        item,
      });
      continue;
    }

    facts.push({
      id: `${item.source}:${item.id}:${primaryRule.category}`,
      category: primaryRule.category,
      status: inferStatus(text),
      title: primaryRule.title,
      snippet: pickSnippet(item, normalizedQuery, primaryRule.keywords),
      tags: matchedTags(text, primaryRule.keywords),
      item,
    });
  }

  const dedupedFacts = Array.from(
    facts.reduce((map, fact) => {
      const key = `${fact.category}:${fact.status}:${normalizeFactKeyText(fact.item.content) || normalizeFactKeyText(fact.snippet)}`;
      const existing = map.get(key);
      if (!existing || new Date(fact.item.createdAt).getTime() > new Date(existing.item.createdAt).getTime()) {
        map.set(key, fact);
      }
      return map;
    }, new Map<string, ResearchFact>()).values(),
  );

  const sortedFacts = dedupedFacts.sort(
    (a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime(),
  );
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
