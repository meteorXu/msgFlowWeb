import { LinkifiedText } from "@/components/linkified-text";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

interface BriefRendererProps {
  content: string;
  className?: string;
}

const CHANNEL_PALETTE = [
  { bg: "#fff7ed", border: "#f97316", text: "#9a3412" },
  { bg: "#ecfeff", border: "#0891b2", text: "#155e75" },
  { bg: "#f0fdf4", border: "#16a34a", text: "#166534" },
  { bg: "#fef2f2", border: "#dc2626", text: "#991b1b" },
  { bg: "#eff6ff", border: "#2563eb", text: "#1e40af" },
  { bg: "#f8fafc", border: "#475569", text: "#334155" },
  { bg: "#fffbeb", border: "#d97706", text: "#92400e" },
  { bg: "#f0fdfa", border: "#0f766e", text: "#115e59" },
];

function hashText(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function channelPalette(channel: string) {
  return CHANNEL_PALETTE[hashText(channel) % CHANNEL_PALETTE.length];
}

function sectionTone(title: string): { label: string; className: string } {
  if (/风险|盲区|Risk/i.test(title)) {
    return { label: "Risk", className: "border-red-200 bg-red-50/70 text-red-950" };
  }
  if (/板块|行业|Sector/i.test(title)) {
    return { label: "Sector", className: "border-sky-200 bg-sky-50/70 text-sky-950" };
  }
  if (/原文|索引|DOCX|Source/i.test(title)) {
    return { label: "Source", className: "border-slate-200 bg-slate-50 text-slate-950" };
  }
  if (/要点|摘要|主线|观点|Memo|Research/i.test(title)) {
    return { label: "Memo", className: "border-amber-200 bg-amber-50/70 text-amber-950" };
  }
  return { label: "View", className: "border-emerald-200 bg-emerald-50/60 text-emerald-950" };
}

function parseSections(content: string): { title: string; lines: string[] }[] {
  const sections: { title: string; lines: string[] }[] = [];
  let current: { title: string; lines: string[] } | null = null;
  let sawExplicitHeading = false;
  let inFence = false;

  for (const rawLine of content.split(/\r?\n/)) {
    if (rawLine.trim().startsWith("```")) {
      inFence = !inFence;
      if (!current) {
        current = { title: "摘要", lines: [] };
        sections.push(current);
      }
      current.lines.push(rawLine);
      continue;
    }

    const heading = !inFence
      ? rawLine.match(/^#{2,3}\s+(.+?)\s*$/)
        ?? rawLine.match(/^([一二三四五六七八九十]+[、.]\s*.+?)\s*$/)
        ?? rawLine.match(/^(\d+[、.]\s*.+?)\s*$/)
      : null;
    if (heading) {
      current = { title: heading[1], lines: [] };
      sections.push(current);
      sawExplicitHeading = true;
      continue;
    }

    if (!current) {
      current = { title: "摘要", lines: [] };
      sections.push(current);
    }
    current.lines.push(rawLine);
  }

  if (!sawExplicitHeading && sections.length === 1) {
    const paragraphs = sections[0].lines
      .join("\n")
      .split(/\n{2,}/)
      .map((part) => part.trim())
      .filter(Boolean);
    if (paragraphs.length >= 3) {
      return paragraphs.map((paragraph, index) => ({
        title: index === 0 ? "摘要" : `要点 ${index + 1}`,
        lines: paragraph.split(/\r?\n/),
      }));
    }
  }

  return sections;
}

function stripBullet(line: string): string {
  return line.replace(/^[-*]\s+/, "").trim();
}

function extractInsightHeading(line: string): string | null {
  const trimmed = line.trim();
  const directHeading = trimmed.match(/^#{4,6}\s+\*\*(.+?)\*\*\s*$/);
  if (directHeading) return directHeading[1].trim();

  const bulletHeading = trimmed.match(/^[-*]\s+\*\*((?:\d+(?:\.\d+)+|\d+)\s+.+?)\*\*\s*$/);
  if (bulletHeading) return bulletHeading[1].trim();

  return null;
}

function renderInsightHeading(title: string, key: string) {
  return (
    <div
      key={key}
      className="relative overflow-hidden rounded-md border border-slate-900/10 bg-[linear-gradient(135deg,#0f172a_0%,#1e293b_58%,#334155_100%)] px-4 py-3 text-white shadow-[0_10px_30px_-18px_rgba(15,23,42,0.9)]"
    >
      <div className="absolute inset-y-0 left-0 w-1.5 bg-amber-400" />
      <div className="pl-2">
        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.24em] text-amber-200/90">
          Key View
        </div>
        <h4 className="text-base font-extrabold leading-7 tracking-tight md:text-[17px]">
          <LinkifiedText text={title} className="font-inherit text-inherit" />
        </h4>
      </div>
    </div>
  );
}

function renderLine(line: string, key: string, compact: boolean) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const insightHeading = extractInsightHeading(trimmed);
  if (insightHeading) {
    return renderInsightHeading(insightHeading, key);
  }

  const channelMatch = trimmed.match(/^[-*]\s+\*\*(.+?)\*\*[:：]\s*(.*)$/);
  if (channelMatch) {
    const [, channel, body] = channelMatch;
    const palette = channelPalette(channel);
    return (
      <li
        key={key}
        className="relative list-none border-l-4 px-4 py-3"
        style={{ borderColor: palette.border, backgroundColor: palette.bg }}
      >
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <span
            className="inline-flex h-6 items-center rounded-sm px-2 text-xs font-semibold"
            style={{ backgroundColor: "white", color: palette.text }}
          >
            {channel}
          </span>
        </div>
        <p className="text-sm leading-7 text-gray-800 md:text-[15px]">
          <LinkifiedText text={body} />
        </p>
      </li>
    );
  }

  if (/^[-*]\s+/.test(trimmed)) {
    return (
      <li
        key={key}
        className={cn(
          "grid grid-cols-[8px_minmax(0,1fr)] gap-3 text-sm leading-7 text-gray-800 md:text-[15px]",
          compact && "text-xs leading-6 text-gray-600 md:text-sm",
        )}
      >
        <span className="mt-3 h-1.5 w-1.5 rounded-full bg-gray-400" />
        <span>
          <LinkifiedText text={stripBullet(trimmed)} />
        </span>
      </li>
    );
  }

  return (
    <p
      key={key}
      className={cn(
        "text-sm leading-7 text-gray-800 md:text-[15px]",
        compact && "text-xs leading-6 text-gray-600 md:text-sm",
      )}
    >
      <LinkifiedText text={trimmed} />
    </p>
  );
}

function renderCodeBlock(lines: string[], key: string) {
  return (
    <pre
      key={key}
      className="max-h-[72vh] overflow-auto whitespace-pre-wrap break-words border border-slate-200 bg-slate-950 px-4 py-4 font-mono text-[12px] leading-6 text-slate-50 shadow-inner md:text-[13px]"
    >
      {lines.join("\n")}
    </pre>
  );
}

function renderSectionLines(lines: string[], sectionIndex: number, compact: boolean) {
  const rendered: ReactNode[] = [];
  let fenceBuffer: string[] | null = null;
  let fenceIndex = 0;

  lines.forEach((line, lineIndex) => {
    if (line.trim().startsWith("```")) {
      if (fenceBuffer) {
        rendered.push(renderCodeBlock(fenceBuffer, `${sectionIndex}-fence-${fenceIndex}`));
        fenceBuffer = null;
        fenceIndex += 1;
      } else {
        fenceBuffer = [];
      }
      return;
    }

    if (fenceBuffer) {
      fenceBuffer.push(line);
      return;
    }

    const node = renderLine(line, `${sectionIndex}-${lineIndex}`, compact);
    if (node) rendered.push(node);
  });

  if (fenceBuffer) {
    rendered.push(renderCodeBlock(fenceBuffer, `${sectionIndex}-fence-open`));
  }

  return rendered;
}

export function BriefRenderer({ content, className }: BriefRendererProps) {
  const sections = parseSections(content);

  return (
    <div className={cn("space-y-7", className)}>
      {sections.map((section, sectionIndex) => {
        const tone = sectionTone(section.title);
        const compact = /原文|索引|DOCX|Source/i.test(section.title);
        const rendered = renderSectionLines(section.lines, sectionIndex, compact);

        return (
          <section key={`${section.title}-${sectionIndex}`} className="scroll-mt-6">
            <header className={cn("mb-4 border px-4 py-3", tone.className)}>
              <div className="flex flex-wrap items-baseline gap-3">
                <span className="text-[10px] font-semibold uppercase tracking-[0.2em] opacity-60">
                  {tone.label}
                </span>
                <h3 className="text-lg font-semibold tracking-tight md:text-xl">{section.title}</h3>
              </div>
            </header>
            <div className={cn("space-y-3", compact && "space-y-2")}>{rendered}</div>
          </section>
        );
      })}
    </div>
  );
}
