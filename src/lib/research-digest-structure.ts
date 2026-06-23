import type { ResearchDigestSection } from "@/lib/research-digest-types";

const SECTION_DEFS: Omit<ResearchDigestSection, "items" | "body">[] = [
  { id: "mainlines", title: "今日主线", eyebrow: "主线判断", tone: "slate" },
  { id: "catalysts", title: "机会与催化", eyebrow: "催化验证", tone: "amber" },
  { id: "risks", title: "分歧与风险", eyebrow: "风险反证", tone: "rose" },
  { id: "channels", title: "分频道摘要", eyebrow: "信源摘要", tone: "sky" },
  { id: "watchlist", title: "跟踪清单", eyebrow: "后续跟踪", tone: "emerald" },
];

const SECTION_ITEM_LIMIT: Record<ResearchDigestSection["id"], number> = {
  mainlines: 10,
  catalysts: 14,
  risks: 12,
  channels: 24,
  watchlist: 16,
};

const SECTION_ALIASES: Record<ResearchDigestSection["id"], RegExp[]> = {
  mainlines: [/今日主线/, /主线/, /证据链/, /核心脉络/],
  catalysts: [/机会/, /催化/, /重点机会/, /事件驱动/],
  risks: [/风险/, /分歧/, /反证/, /未验证/],
  channels: [/分频道/, /频道摘要/, /信源/, /来源/],
  watchlist: [/跟踪/, /清单/, /观察/, /待验证/, /后续/],
};

function stripMarkdown(line: string): string {
  return line
    .replace(/^#{1,6}\s*/, "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\d+[.)、]\s*/, "")
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .trim();
}

function normalizeText(raw: string): string {
  return stripMarkdown(raw)
    .replace(/\s+/g, " ")
    .replace(/^[:：;；,，.。]+/, "")
    .trim();
}

function sectionIdForHeading(heading: string): ResearchDigestSection["id"] | null {
  const clean = stripMarkdown(heading);
  for (const def of SECTION_DEFS) {
    if (SECTION_ALIASES[def.id].some((pattern) => pattern.test(clean))) return def.id;
  }
  return null;
}

function looksLikeStandaloneLead(line: string): boolean {
  const clean = normalizeText(line);
  return clean.length > 0
    && clean.length <= 18
    && !/[。；;，,：:]/.test(clean);
}

function pushUnique(target: string[], raw: string): void {
  const item = normalizeText(raw);
  if (item.length < 4) return;
  if (!target.includes(item)) target.push(item);
}

function parseItems(lines: string[], sectionId: ResearchDigestSection["id"]): string[] {
  const items: string[] = [];
  let current = "";
  let currentStartedWithLead = false;

  const flush = () => {
    pushUnique(items, current);
    current = "";
    currentStartedWithLead = false;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const bullet = /^[-*+]\s+/.test(line) || /^\d+[.)、]\s+/.test(line);
    if (bullet) {
      flush();
      current = normalizeText(line);
      continue;
    }

    if (!current) {
      current = normalizeText(line);
      currentStartedWithLead = looksLikeStandaloneLead(line);
      continue;
    }

    if (currentStartedWithLead || sectionId === "catalysts") {
      current = `${current} ${normalizeText(line)}`;
      continue;
    }

    flush();
    current = normalizeText(line);
    currentStartedWithLead = looksLikeStandaloneLead(line);
  }
  flush();

  return items;
}

function splitLooseItems(content: string): string[] {
  return content
    .split(/\n+|(?<=。)\s*/)
    .map(normalizeText)
    .filter((item) => item.length >= 8);
}

export function buildResearchDigestSections(content: string): ResearchDigestSection[] {
  const rawBuckets = new Map<ResearchDigestSection["id"], string[]>(
    SECTION_DEFS.map((def) => [def.id, []]),
  );
  let current: ResearchDigestSection["id"] | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      if (current) rawBuckets.get(current)!.push("");
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) {
      current = sectionIdForHeading(line) ?? current;
      continue;
    }

    const inferred = !current ? sectionIdForHeading(line) : null;
    if (inferred && line.length <= 28) {
      current = inferred;
      continue;
    }

    if (current) rawBuckets.get(current)!.push(line);
  }

  const totalRawLines = [...rawBuckets.values()].reduce(
    (sum, lines) => sum + lines.filter((line) => line.trim()).length,
    0,
  );
  if (totalRawLines === 0) {
    rawBuckets.set("mainlines", splitLooseItems(content).slice(0, 8));
  }

  return SECTION_DEFS.map((def) => {
    const lines = rawBuckets.get(def.id) ?? [];
    const items = parseItems(lines, def.id).slice(0, SECTION_ITEM_LIMIT[def.id]);
    return {
      ...def,
      body: lines.join("\n").trim(),
      items,
    };
  });
}
