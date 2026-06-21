import type { ResearchDigestSection } from "@/lib/research-digest-types";

const SECTION_DEFS: Omit<ResearchDigestSection, "items">[] = [
  { id: "mainlines", title: "今日主线", eyebrow: "Thesis", tone: "slate" },
  { id: "catalysts", title: "机会与催化", eyebrow: "Catalysts", tone: "amber" },
  { id: "risks", title: "分歧与风险", eyebrow: "Risks", tone: "rose" },
  { id: "channels", title: "分频道摘要", eyebrow: "Sources", tone: "sky" },
  { id: "watchlist", title: "跟踪清单", eyebrow: "Watchlist", tone: "emerald" },
];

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

function sectionIdForHeading(heading: string): ResearchDigestSection["id"] | null {
  const clean = stripMarkdown(heading);
  for (const def of SECTION_DEFS) {
    if (SECTION_ALIASES[def.id].some((pattern) => pattern.test(clean))) return def.id;
  }
  return null;
}

function normalizeItem(raw: string): string {
  return stripMarkdown(raw)
    .replace(/\s+/g, " ")
    .replace(/^[:：;；,，.。]+/, "")
    .trim();
}

function pushItem(target: string[], raw: string): void {
  const item = normalizeItem(raw);
  if (item.length < 4) return;
  if (target.some((existing) => existing === item)) return;
  target.push(item);
}

function splitLooseItems(content: string): string[] {
  return content
    .split(/\n+|(?<=。)\s*/)
    .map(normalizeItem)
    .filter((item) => item.length >= 8);
}

export function buildResearchDigestSections(content: string): ResearchDigestSection[] {
  const buckets = new Map<ResearchDigestSection["id"], string[]>(
    SECTION_DEFS.map((def) => [def.id, []]),
  );
  let current: ResearchDigestSection["id"] | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (!current || paragraph.length === 0) return;
    pushItem(buckets.get(current)!, paragraph.join(" "));
    paragraph = [];
  };

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      flushParagraph();
      continue;
    }

    if (/^#{1,6}\s+/.test(line)) {
      flushParagraph();
      current = sectionIdForHeading(line) ?? current;
      continue;
    }

    const inferred = !current ? sectionIdForHeading(line) : null;
    if (inferred && line.length <= 28) {
      flushParagraph();
      current = inferred;
      continue;
    }

    const bullet = /^[-*+]\s+/.test(line) || /^\d+[.)、]\s+/.test(line);
    if (bullet) {
      flushParagraph();
      pushItem(buckets.get(current ?? "mainlines")!, line);
      continue;
    }

    paragraph.push(line);
  }
  flushParagraph();

  const totalItems = [...buckets.values()].reduce((sum, items) => sum + items.length, 0);
  if (totalItems === 0) {
    const loose = splitLooseItems(content).slice(0, 8);
    for (const item of loose) pushItem(buckets.get("mainlines")!, item);
  }

  return SECTION_DEFS.map((def) => ({
    ...def,
    items: (buckets.get(def.id) ?? []).slice(0, def.id === "channels" ? 8 : 6),
  }));
}
