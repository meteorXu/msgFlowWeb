"use client";

import useSWR from "swr";
import {
  AlertTriangle,
  BarChart3,
  Clock,
  FileText,
  ListChecks,
  Loader2,
  RadioTower,
  Sparkles,
  Target,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { buildResearchDigestSections } from "@/lib/research-digest-structure";
import type { ResearchDigestSection } from "@/lib/research-digest-types";

interface ResearchDigest {
  content: string;
  sections?: ResearchDigestSection[];
  generatedAt: string;
  model: string;
  window: {
    startLabel: string;
    endLabel: string;
  };
  sourceCount: number;
  messageCount: number;
  chunkCount?: number;
}

interface DigestResponse {
  key: string;
  digest: ResearchDigest | null;
}

const sectionChrome: Record<ResearchDigestSection["tone"], {
  icon: LucideIcon;
  rail: string;
  dot: string;
  label: string;
  wash: string;
}> = {
  slate: {
    icon: Target,
    rail: "border-l-slate-700",
    dot: "bg-slate-900",
    label: "text-slate-700",
    wash: "bg-slate-50",
  },
  amber: {
    icon: Sparkles,
    rail: "border-l-amber-500",
    dot: "bg-amber-500",
    label: "text-amber-700",
    wash: "bg-amber-50/70",
  },
  rose: {
    icon: AlertTriangle,
    rail: "border-l-rose-500",
    dot: "bg-rose-500",
    label: "text-rose-700",
    wash: "bg-rose-50/70",
  },
  sky: {
    icon: RadioTower,
    rail: "border-l-sky-500",
    dot: "bg-sky-500",
    label: "text-sky-700",
    wash: "bg-sky-50/70",
  },
  emerald: {
    icon: ListChecks,
    rail: "border-l-emerald-500",
    dot: "bg-emerald-500",
    label: "text-emerald-700",
    wash: "bg-emerald-50/70",
  },
};

async function fetcher(url: string): Promise<DigestResponse> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function hasDigestContent(digest: ResearchDigest | null | undefined): digest is ResearchDigest {
  return typeof digest?.content === "string" && digest.content.trim().length > 0;
}

function formatGeneratedAt(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function digestSections(digest: ResearchDigest): ResearchDigestSection[] {
  return Array.isArray(digest.sections) && digest.sections.length > 0
    ? digest.sections
    : buildResearchDigestSections(digest.content);
}

function EmptySection() {
  return <p className="text-sm leading-6 text-slate-400">本窗口暂无明确新增信息，等待后续信源补充验证。</p>;
}

function MainlineContent({ items }: { items: string[] }) {
  if (items.length === 0) return <EmptySection />;
  return (
    <div className="space-y-3">
      {items.map((item, index) => (
        <div key={index} className="grid grid-cols-[2rem_1fr] gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-xs font-semibold text-white">
            {index + 1}
          </span>
          <p className="min-w-0 text-sm leading-6 text-slate-700">{item}</p>
        </div>
      ))}
    </div>
  );
}

function splitCatalystText(text: string): string[] {
  const coarse = text
    .replace(/([。；;])\s*/g, "$1\n")
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const part of coarse) {
    if (part.length <= 72) {
      chunks.push(part);
      continue;
    }

    let current = "";
    for (const piece of part.split(/(?<=[，,、])\s*/).filter(Boolean)) {
      if (current && `${current}${piece}`.length > 56) {
        chunks.push(current.trim());
        current = piece;
      } else {
        current += piece;
      }
    }
    if (current.trim()) chunks.push(current.trim());
  }

  return chunks.length > 0 ? chunks : [text];
}

function CatalystContent({ items }: { items: string[] }) {
  if (items.length === 0) return <EmptySection />;
  return (
    <div className="space-y-4">
      {items.map((item, index) => (
        <div key={index} className="border-l border-amber-300 pl-3">
          <div className="space-y-2">
            {splitCatalystText(item).map((line, lineIndex) => (
              <p key={lineIndex} className="text-sm leading-7 text-slate-700">
                {line}
              </p>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function PlainListContent({ items, tone }: { items: string[]; tone: ResearchDigestSection["tone"] }) {
  if (items.length === 0) return <EmptySection />;
  const chrome = sectionChrome[tone];
  return (
    <ul className="space-y-2.5">
      {items.map((item, index) => (
        <li key={index} className="grid grid-cols-[0.65rem_1fr] gap-2 text-sm leading-6 text-slate-700">
          <span className={`mt-2 h-1.5 w-1.5 rounded-full ${chrome.dot}`} />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}

function SectionContent({ section }: { section: ResearchDigestSection }) {
  if (section.id === "mainlines") return <MainlineContent items={section.items} />;
  if (section.id === "catalysts") return <CatalystContent items={section.items} />;
  return <PlainListContent items={section.items} tone={section.tone} />;
}

function ResearchDigestStructured({ sections }: { sections: ResearchDigestSection[] }) {
  return (
    <div className="divide-y divide-slate-200">
      {sections.map((section) => {
        const chrome = sectionChrome[section.tone];
        const Icon = chrome.icon;
        return (
          <section key={section.id} className={`border-l-4 ${chrome.rail} py-5 pl-4 pr-1 first:pt-0 last:pb-0 sm:pl-5`}>
            <div className="mb-3 flex min-w-0 items-center gap-2.5">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${chrome.dot} text-white shadow-sm`}>
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className={`text-[11px] font-semibold tracking-[0.16em] ${chrome.label}`}>
                  {section.eyebrow}
                </div>
                <h3 className="text-base font-semibold tracking-tight text-slate-950">
                  {section.title}
                </h3>
              </div>
            </div>
            <div className={`rounded-md ${chrome.wash} px-3 py-3`}>
              <SectionContent section={section} />
            </div>
          </section>
        );
      })}
    </div>
  );
}

export default function ResearchDigestPanel() {
  const { data, error, isLoading } = useSWR<DigestResponse>(
    "/api/research/digest",
    fetcher,
    { revalidateOnFocus: false },
  );
  const digest = hasDigestContent(data?.digest) ? data.digest : null;
  // "分频道摘要"改由独立的 ResearchChannelDigestPanel 渐进式渲染,这里过滤掉旧的 channels 段。
  const sections = digest ? digestSections(digest).filter((s) => s.id !== "channels") : [];

  return (
    <Card className="mb-8 overflow-hidden border-slate-200 shadow-sm">
      <CardHeader className="border-b border-slate-200 bg-[linear-gradient(135deg,#f8fafc_0%,#ffffff_48%,#fff7ed_100%)] pb-4 pt-5 dark:bg-[linear-gradient(135deg,rgba(30,41,59,0.80)_0%,rgba(23,23,23,0.96)_48%,rgba(120,53,15,0.18)_100%)]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              <BarChart3 className="h-4 w-4" />
              24h Research Brief
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">
              今日智库聚合：主线、催化与风险敞口
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              {digest
                ? "按过去 24 小时智库信源滚动生成，只固定章节边界，保留研究表达的自然层次，便于扫描、验证和复盘。"
                : "后台每 6 小时刷新过去 24 小时智库频道内容，生成前先展示最新信源脉络。"}
            </p>
          </div>
          <div className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-primary/25 bg-white/80 px-3.5 text-sm font-medium text-primary shadow-sm">
            <Clock className="h-4 w-4" />
            每 6 小时滚动刷新
          </div>
        </div>
        {digest && (
          <div className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">覆盖窗口</span>
              <div className="mt-1 truncate font-medium text-foreground">
                {digest.window.startLabel} - {digest.window.endLabel}
              </div>
            </div>
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">信源密度</span>
              <div className="mt-1 font-medium text-foreground">
                {digest.sourceCount} 个频道 / {digest.messageCount} 条材料
              </div>
            </div>
            <div className="rounded-md border border-border/70 bg-white/75 px-3 py-2">
              <span className="text-muted-foreground">处理方式</span>
              <div className="mt-1 truncate font-medium text-foreground">
                {digest.chunkCount ?? 1} 个分块 · {digest.model}
              </div>
            </div>
          </div>
        )}
      </CardHeader>
      <CardContent className="bg-[linear-gradient(180deg,#ffffff_0%,#f8fafc_100%)] pt-0 dark:bg-[linear-gradient(180deg,rgba(23,23,23,0.98)_0%,rgba(30,41,59,0.72)_100%)]">
        {isLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取 24h 智库摘要
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-muted-foreground">暂时无法读取智库聚合</p>
        ) : digest ? (
          <div className="space-y-4 py-4">
            <div className="flex items-center gap-2 border-b border-border/70 pb-3 text-xs font-semibold tracking-[0.16em] text-muted-foreground">
              <FileText className="h-3.5 w-3.5" />
              结构化研究简报
            </div>
            <div className="bg-white/90 px-2 py-1 sm:px-3">
              <ResearchDigestStructured sections={sections} />
            </div>
            <p className="text-[11px] text-muted-foreground">
              生成于 {formatGeneratedAt(digest.generatedAt)}
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-border px-4 py-6 text-sm text-muted-foreground">
            今日尚未生成智库聚合，可先查看下方 24 小时信源脉络。
          </div>
        )}
      </CardContent>
    </Card>
  );
}
