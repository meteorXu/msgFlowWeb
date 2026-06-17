"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  CircleDashed,
  ExternalLink,
  History,
  Link as LinkIcon,
  Loader2,
  Network,
  Search,
  ShieldAlert,
  Sparkles,
  BookOpenText,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { LinkifiedText } from "@/components/linkified-text";
import {
  buildResearchDossier,
  categoryLabel,
  statusLabel,
  type ResearchFact,
  type ResearchFactCategory,
  type ResearchFactStatus,
} from "@/lib/research-dossier";
import type { ResearchSearchItem, ResearchSearchResult } from "@/lib/research-search";
import type { PersistedStockFact } from "@/lib/stock-facts";

interface ResearchStockDossierProps {
  stockName: string;
  initialHotItems: ResearchSearchItem[];
  persistedFacts: PersistedStockFact[];
}

const CATEGORY_ORDER: ResearchFactCategory[] = [
  "catalyst",
  "performance",
  "industry",
  "institution",
  "risk",
  "refutation",
  "source",
];

function formatTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function shortTime(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clip(text: string, max = 420): string {
  const normalized = text.trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function statusClassName(status: ResearchFactStatus): string {
  switch (status) {
    case "verified":
      return "border-emerald-200 bg-emerald-50 text-emerald-700";
    case "risk":
      return "border-amber-200 bg-amber-50 text-amber-800";
    case "invalidated":
      return "border-rose-200 bg-rose-50 text-rose-700";
    default:
      return "border-slate-200 bg-slate-50 text-slate-600";
  }
}

function StatusIcon({ status }: { status: ResearchFactStatus }) {
  if (status === "verified") return <CheckCircle2 className="h-3.5 w-3.5" />;
  if (status === "risk") return <AlertTriangle className="h-3.5 w-3.5" />;
  if (status === "invalidated") return <XCircle className="h-3.5 w-3.5" />;
  return <CircleDashed className="h-3.5 w-3.5" />;
}

function categoryAccent(category: ResearchFactCategory): string {
  switch (category) {
    case "catalyst":
      return "border-l-sky-500";
    case "performance":
      return "border-l-emerald-500";
    case "industry":
      return "border-l-indigo-500";
    case "institution":
      return "border-l-violet-500";
    case "risk":
      return "border-l-amber-500";
    case "refutation":
      return "border-l-rose-500";
    default:
      return "border-l-slate-400";
  }
}

async function fetchHistory(query: string): Promise<ResearchSearchResult> {
  const res = await fetch(
    `/api/research/search?q=${encodeURIComponent(query)}&scope=history`,
    { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

function EvidenceSource({ fact }: { fact: ResearchFact }) {
  const { item } = fact;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white text-xs font-semibold text-slate-700">
        {item.channelIcon || item.channelName.slice(0, 1)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-slate-950">{item.channelName}</p>
        <p className="text-xs text-slate-500">{shortTime(item.createdAt)}</p>
      </div>
    </div>
  );
}

function parseLinksJson(value: string | null): { id: string; url: string; urlType: string; fetchStatus: string }[] {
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

export default function ResearchStockDossier({
  stockName,
  initialHotItems,
  persistedFacts,
}: ResearchStockDossierProps) {
  const [historyItems, setHistoryItems] = useState<ResearchSearchItem[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [error, setError] = useState("");

  const items = useMemo(() => {
    const byKey = new Map<string, ResearchSearchItem>();
    for (const item of [...initialHotItems, ...historyItems]) {
      byKey.set(`${item.source}:${item.id}`, item);
    }
    return Array.from(byKey.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [historyItems, initialHotItems]);

  const dossier = useMemo(() => buildResearchDossier(stockName, items), [items, stockName]);
  const latestPersistedFacts = useMemo(() => persistedFacts.slice(0, 6), [persistedFacts]);

  async function loadHistory() {
    if (loadingHistory || historyLoaded) return;
    setLoadingHistory(true);
    setError("");
    try {
      const result = await fetchHistory(stockName);
      setHistoryItems(result.items);
      setHistoryLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "历史归档查询失败");
    } finally {
      setLoadingHistory(false);
    }
  }

  const topChannels = dossier.channelStats.slice(0, 6);
  const latestLabel = dossier.latestAt ? formatTime(dossier.latestAt) : "暂无";

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className="mb-5">
        <Link
          href="/research"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 transition-colors hover:text-slate-950"
        >
          <ArrowLeft className="h-4 w-4" />
          返回智库
        </Link>
      </div>

      <section className="overflow-hidden rounded-lg border border-slate-200 bg-[linear-gradient(135deg,#f8fafc,#fff,#eef6ff)]">
        <div className="grid gap-6 px-5 py-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:px-7">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="gap-1 border-sky-200 bg-sky-50 text-sky-800">
                <Search className="h-3.5 w-3.5" />
                个股情报档案
              </Badge>
              <Badge variant="outline" className="gap-1 border-slate-300 bg-white/70 text-slate-700">
                <Network className="h-3.5 w-3.5" />
                事实验证链
              </Badge>
            </div>
            <h1 className="text-3xl font-semibold tracking-tight text-slate-950 md:text-5xl">
              {stockName}
            </h1>
            <p className="mt-3 max-w-3xl text-sm leading-7 text-slate-600 md:text-base">
              从智库消息、OCR 文本和研报链接中抽取可追溯线索,按催化、业绩、产业链、机构观点、风险和反证归档。每条判断都保留原始证据,用于后续盘后验证和复盘。
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-md border border-white/80 bg-white/80 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">证据</div>
              <div className="mt-2 text-3xl font-semibold tabular-nums text-slate-950">{dossier.evidenceCount}</div>
              <div className="mt-1 text-xs text-slate-500">热库 {dossier.hotCount} / 归档 {dossier.historyCount}</div>
            </div>
            <div className="rounded-md border border-white/80 bg-white/80 p-4 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">链接</div>
              <div className="mt-2 text-3xl font-semibold tabular-nums text-slate-950">{dossier.linkCount}</div>
              <div className="mt-1 text-xs text-slate-500">研报原文与外部材料</div>
            </div>
            <div className="col-span-2 rounded-md border border-white/80 bg-white/80 p-4 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">
                <TrendingUp className="h-3.5 w-3.5" />
                最新线索
              </div>
              <div className="mt-2 text-sm font-semibold text-slate-950">{latestLabel}</div>
            </div>
          </div>
        </div>
      </section>

      <section className="mt-5 rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Fact Ledger</p>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">已沉淀事实账本</h2>
          </div>
          <BookOpenText className="h-5 w-5 text-slate-400" />
        </div>
        {persistedFacts.length === 0 ? (
          <div className="px-5 py-10 text-sm text-slate-500">当前还没有沉淀出可复用的事实卡片，热库命中后会自动补齐。</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {latestPersistedFacts.map((fact) => (
              <article key={fact.id} className="px-5 py-4">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Badge variant="outline" className="border-slate-200 bg-white text-slate-700">
                    {categoryLabel(fact.category)}
                  </Badge>
                  <Badge variant="outline" className={`gap-1 ${statusClassName(fact.status)}`}>
                    <StatusIcon status={fact.status} />
                    {statusLabel(fact.status)}
                  </Badge>
                  <span className="text-xs text-slate-500">
                    首次 {formatTime(fact.firstSeenAt)} · 最近 {formatTime(fact.latestSeenAt)}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-950">{fact.title}</div>
                <p className="mt-2 text-sm leading-7 text-slate-700">{fact.summary}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {fact.tags.map((tag) => (
                    <span key={tag} className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-600">
                      {tag}
                    </span>
                  ))}
                </div>
                {fact.evidence[0] ? (
                  <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                    <div className="mb-1 font-semibold text-slate-900">{fact.evidence[0].channelName}</div>
                    <div>{fact.evidence[0].snippet}</div>
                    {parseLinksJson(fact.evidence[0].linksJson).length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {parseLinksJson(fact.evidence[0].linksJson).map((link, index) => (
                          <a
                            key={link.id || `${link.url}-${index}`}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-sky-800 hover:text-sky-950"
                          >
                            <ExternalLink className="h-3 w-3" />
                            原文 {index + 1}
                          </a>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="mt-5 flex flex-col gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-sm text-slate-600">
          默认展示近 7 天热库;历史归档按需追加,避免首次进入页面长时间等待。
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={loadHistory}
          disabled={loadingHistory || historyLoaded}
          className="h-9 rounded-md"
        >
          {loadingHistory ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
          {historyLoaded ? `已加载历史 ${historyItems.length} 条` : "追加历史归档"}
        </Button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      {items.length === 0 ? (
        <section className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white py-14 text-center">
          <p className="text-sm text-slate-500">暂未找到与 {stockName} 相关的智库线索。</p>
        </section>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <main className="space-y-6">
            <section className="rounded-lg border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Signal Map</p>
                  <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">交易线索分布</h2>
                </div>
                <BarChart3 className="h-5 w-5 text-slate-400" />
              </div>
              <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {CATEGORY_ORDER.map((category) => (
                  <div key={category} className={`rounded-md border border-slate-200 border-l-4 bg-slate-50/60 p-4 ${categoryAccent(category)}`}>
                    <div className="text-sm font-semibold text-slate-950">{categoryLabel(category)}</div>
                    <div className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
                      {dossier.categoryCounts[category]}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Verification Chain</p>
                <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">事实验证链</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {dossier.facts.map((fact) => (
                  <article key={fact.id} className={`border-l-4 px-5 py-4 ${categoryAccent(fact.category)}`}>
                    <div className="grid gap-3 lg:grid-cols-[170px_minmax(0,1fr)]">
                      <EvidenceSource fact={fact} />
                      <div className="min-w-0">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <Badge variant="outline" className="border-slate-200 bg-white text-slate-700">
                            {fact.title}
                          </Badge>
                          <Badge variant="outline" className={`gap-1 ${statusClassName(fact.status)}`}>
                            <StatusIcon status={fact.status} />
                            {statusLabel(fact.status)}
                          </Badge>
                          <Badge variant="outline" className="border-slate-200 bg-white text-slate-500">
                            {fact.item.source === "hot" ? "近 7 天" : "历史归档"}
                          </Badge>
                        </div>
                        <p className="text-[15px] leading-7 text-slate-800">{fact.snippet}</p>
                        {fact.tags.length > 0 && (
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {fact.tags.map((tag) => (
                              <span key={tag} className="rounded bg-slate-100 px-2 py-1 text-xs text-slate-600">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
                          {fact.item.source === "hot" ? (
                            <Link
                              href={`/content/${fact.item.channelId}?messageId=${fact.item.id}`}
                              className="inline-flex items-center gap-1 font-medium text-sky-800 hover:text-sky-950"
                            >
                              查看原始消息
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          ) : (
                            <span className="text-slate-500">历史归档快照</span>
                          )}
                          {fact.item.links.map((link, index) => (
                            <a
                              key={link.id || `${link.url}-${index}`}
                              href={link.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-sky-800 hover:text-sky-950"
                            >
                              <LinkIcon className="h-3 w-3" />
                              原文 {index + 1}
                            </a>
                          ))}
                        </div>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Evidence Timeline</p>
                <h2 className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">原始证据时间线</h2>
              </div>
              <div className="divide-y divide-slate-100">
                {items.map((item) => (
                  <article key={`${item.source}:${item.id}`} className="grid gap-4 px-5 py-5 md:grid-cols-[180px_minmax(0,1fr)]">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-sm font-semibold">
                          {item.channelIcon || item.channelName.slice(0, 1)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-950">{item.channelName}</p>
                          <p className="text-xs text-slate-500">{formatTime(item.createdAt)}</p>
                        </div>
                      </div>
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm leading-7 text-slate-800">
                        <LinkifiedText text={clip(item.content)} />
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {item.links.map((link, index) => (
                          <a
                            key={link.id || `${link.url}-${index}`}
                            href={link.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                          >
                            <ExternalLink className="h-3 w-3" />
                            原文 {index + 1}
                          </a>
                        ))}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </main>

          <aside className="space-y-4">
            <section className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-950">
                <ShieldAlert className="h-4 w-4 text-slate-500" />
                验证状态
              </div>
              <div className="space-y-2">
                {(Object.keys(dossier.statusCounts) as ResearchFactStatus[]).map((status) => (
                  <div key={status} className="flex items-center justify-between rounded-md bg-slate-50 px-3 py-2 text-sm">
                    <span className="inline-flex items-center gap-1.5 text-slate-700">
                      <StatusIcon status={status} />
                      {statusLabel(status)}
                    </span>
                    <span className="font-semibold tabular-nums text-slate-950">{dossier.statusCounts[status]}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-950">
                <Sparkles className="h-4 w-4 text-slate-500" />
                主要信源
              </div>
              <div className="space-y-2">
                {topChannels.map((channel) => (
                  <div key={channel.channelId} className="flex items-center justify-between gap-3 rounded-md bg-slate-50 px-3 py-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900">
                        {channel.channelIcon || ""} {channel.channelName}
                      </div>
                      <div className="text-xs text-slate-500">{shortTime(channel.latestAt)}</div>
                    </div>
                    <span className="rounded bg-white px-2 py-1 text-xs font-semibold tabular-nums text-slate-700">
                      {channel.count}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
