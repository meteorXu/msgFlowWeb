import crypto from "crypto";
import type { ResearchSearchItem } from "@/lib/research-search";
import {
  includesAnyKeyword,
  matchedResearchTags,
  normalizeResearchText,
  pickResearchSnippet,
} from "@/lib/research-fact-utils";

export type ResearchFactStatus = "watching" | "verified" | "risk" | "invalidated";

export type ResearchFactCategory =
  | "catalyst"
  | "performance"
  | "industry"
  | "institution"
  | "risk"
  | "refutation"
  | "source";

export interface ResearchFactRule {
  category: ResearchFactCategory;
  title: string;
  keywords: string[];
}

export interface CanonicalResearchFact {
  id: string;
  category: ResearchFactCategory;
  status: ResearchFactStatus;
  title: string;
  summary: string;
  tags: string[];
  item: ResearchSearchItem;
  sourceHash: string;
  identityKey: string;
}

export const RESEARCH_FACT_RULES: ResearchFactRule[] = [
  {
    category: "catalyst",
    title: "催化与事件",
    keywords: ["催化", "订单", "中标", "涨价", "新品", "发布", "落地", "并购", "重组", "扩产", "供货", "客户", "签约"],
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
    keywords: ["调研", "纪要", "机构", "卖方", "券商", "研报", "路演", "专家", "电话会", "会议", "深度"],
  },
  {
    category: "risk",
    title: "风险与分歧",
    keywords: ["风险", "减持", "亏损", "监管", "下滑", "下降", "不及预期", "跌价", "压力", "竞争"],
  },
  {
    category: "refutation",
    title: "证伪与澄清",
    keywords: ["证伪", "辟谣", "澄清", "不属实", "否认", "取消", "暂停", "未获", "未确认", "未达成"],
  },
];

const STATUS_RULES: { status: ResearchFactStatus; keywords: string[] }[] = [
  { status: "invalidated", keywords: ["证伪", "辟谣", "澄清", "不属实", "否认", "取消", "暂停", "未确认", "未达成"] },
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

const STATUS_PRIORITY: Record<ResearchFactStatus, number> = {
  invalidated: 0,
  risk: 1,
  verified: 2,
  watching: 3,
};

export function categoryLabel(category: ResearchFactCategory): string {
  return RESEARCH_FACT_RULES.find((rule) => rule.category === category)?.title ?? "原始线索";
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

export function inferResearchFactStatus(text: string): ResearchFactStatus {
  for (const rule of STATUS_RULES) {
    if (includesAnyKeyword(text, rule.keywords)) return rule.status;
  }
  return "watching";
}

export function pickPrimaryResearchFactRule(text: string): ResearchFactRule | null {
  const matched = RESEARCH_FACT_RULES.filter((rule) => includesAnyKeyword(text, rule.keywords));
  return matched.sort((a, b) => CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category])[0] ?? null;
}

export function canonicalFactText(text: string, max = 180): string {
  return normalizeResearchText(text)
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/g, "")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, "")
    .replace(/[【】\[\]（）()《》<>“”"'`~!！?？,，.。:：;；、|｜\s]/g, "")
    .toLowerCase()
    .slice(0, max);
}

export function buildResearchFactIdentity(input: {
  stockName: string;
  category: ResearchFactCategory;
  title: string;
  summary: string;
}): string {
  return JSON.stringify({
    stockName: canonicalFactText(input.stockName, 80),
    category: input.category,
    title: input.title,
    summary: canonicalFactText(input.summary, 180),
  });
}

export function buildResearchFactHash(input: {
  stockName: string;
  category: ResearchFactCategory;
  title: string;
  summary: string;
}): string {
  return crypto.createHash("sha1").update(buildResearchFactIdentity(input)).digest("hex");
}

export function buildResearchFactDisplayIdentity(input: {
  stockName: string;
  summary: string;
}): string {
  return JSON.stringify({
    stockName: canonicalFactText(input.stockName, 80),
    summary: canonicalFactText(input.summary, 220),
  });
}

export function buildResearchFactDisplayHash(input: {
  stockName: string;
  summary: string;
}): string {
  return crypto.createHash("sha1").update(buildResearchFactDisplayIdentity(input)).digest("hex");
}

export function compareResearchFactPriority(
  a: { category: ResearchFactCategory; status: ResearchFactStatus },
  b: { category: ResearchFactCategory; status: ResearchFactStatus },
): number {
  const statusDelta = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
  if (statusDelta !== 0) return statusDelta;
  return CATEGORY_PRIORITY[a.category] - CATEGORY_PRIORITY[b.category];
}

export function buildSourceKey(item: ResearchSearchItem, category: ResearchFactCategory): string {
  return `${item.id}:${category}`;
}

export function buildCanonicalResearchFact(
  stockName: string,
  item: ResearchSearchItem,
): CanonicalResearchFact {
  const query = normalizeResearchText(stockName);
  const text = normalizeResearchText(item.content);
  const primaryRule = pickPrimaryResearchFactRule(text);
  const category = primaryRule?.category ?? "source";
  const title = primaryRule?.title ?? "原始线索";
  const keywords = primaryRule?.keywords ?? [query];
  const summary = pickResearchSnippet(item, query, keywords, 220);
  const status = inferResearchFactStatus(text);
  const tags = primaryRule ? matchedResearchTags(text, primaryRule.keywords) : (query ? [query] : []);
  const sourceHash = buildResearchFactDisplayHash({ stockName, summary });

  return {
    id: buildSourceKey(item, category),
    category,
    status,
    title,
    summary,
    tags,
    item,
    sourceHash,
    identityKey: sourceHash,
  };
}

export function dedupeCanonicalResearchFacts<T extends CanonicalResearchFact>(facts: T[]): T[] {
  const byIdentity = new Map<string, T>();
  for (const fact of facts) {
    const existing = byIdentity.get(fact.identityKey);
    if (!existing || new Date(fact.item.createdAt).getTime() > new Date(existing.item.createdAt).getTime()) {
      byIdentity.set(fact.identityKey, fact);
    }
  }
  return Array.from(byIdentity.values()).sort(
    (a, b) => new Date(b.item.createdAt).getTime() - new Date(a.item.createdAt).getTime(),
  );
}
