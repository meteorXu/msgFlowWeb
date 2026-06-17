"use client";

import { FormEvent, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Building2,
  Clock3,
  ExternalLink,
  FileSearch,
  History,
  Loader2,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LinkifiedText } from "@/components/linkified-text";
import type { ResearchSearchItem, ResearchSearchResult } from "@/lib/research-search";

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

function clip(text: string, max = 260): string {
  const normalized = text.trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

async function fetchSearch(query: string, scope: "hot" | "history"): Promise<ResearchSearchResult> {
  const res = await fetch(
    `/api/research/search?q=${encodeURIComponent(query)}&scope=${scope}`,
    { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || `HTTP ${res.status}`);
  return data;
}

export default function ResearchStockSearch() {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const [hotItems, setHotItems] = useState<ResearchSearchItem[]>([]);
  const [historyItems, setHistoryItems] = useState<ResearchSearchItem[]>([]);
  const [loadingHot, setLoadingHot] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [error, setError] = useState("");

  const mergedItems = useMemo(() => {
    const byId = new Map<string, ResearchSearchItem>();
    for (const item of [...hotItems, ...historyItems]) {
      byId.set(`${item.source}:${item.id}`, item);
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [historyItems, hotItems]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextQuery = input.trim();
    if (nextQuery.length < 2) {
      setError("请输入至少 2 个字符的个股名称或关键词");
      return;
    }

    setQuery(nextQuery);
    setError("");
    setLoadingHot(true);
    setHistoryLoaded(false);
    setHistoryItems([]);
    try {
      const result = await fetchSearch(nextQuery, "hot");
      setHotItems(result.items);
    } catch (err) {
      setHotItems([]);
      setError(err instanceof Error ? err.message : "查询失败");
    } finally {
      setLoadingHot(false);
    }
  }

  async function loadHistory() {
    if (!query || loadingHistory || historyLoaded) return;
    setLoadingHistory(true);
    setError("");
    try {
      const result = await fetchSearch(query, "history");
      setHistoryItems(result.items);
      setHistoryLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "历史资料查询失败");
    } finally {
      setLoadingHistory(false);
    }
  }

  return (
    <section className="overflow-hidden border border-slate-300 bg-white shadow-sm">
      <div className="border-b border-slate-200 bg-slate-950 px-5 py-5 text-white sm:px-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-sky-300">
              <Building2 className="h-4 w-4" />
              Report & View Search
            </div>
            <h2 className="mt-2 text-xl font-semibold sm:text-2xl">研报观点检索与历史归档</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              在当前页先筛出近 7 天智库证据，必要时继续拉取历史归档；确认线索后再打开个股档案沉淀事实账本。
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Clock3 className="h-3.5 w-3.5" />
            研报观点 · 历史补全
          </div>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <Input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder="输入个股名称，例如：中际旭创、贵州茅台"
              className="h-11 rounded-none border-slate-300 pl-10"
            />
          </div>
          <Button
            type="submit"
            disabled={loadingHot}
            className="h-11 rounded-none bg-sky-800 px-5 hover:bg-sky-900"
          >
            {loadingHot ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            查询近 7 天
          </Button>
        </form>

        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

        {query && !loadingHot && (
          <div className="mt-5 flex flex-col gap-3 border-y border-slate-200 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-sm text-slate-600">
              <span className="font-semibold text-slate-950">{query}</span>
              <span className="ml-2">当前显示 {mergedItems.length} 条</span>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Button
                type="button"
                variant="outline"
                onClick={loadHistory}
                disabled={loadingHistory || historyLoaded}
                className="h-9 rounded-none"
              >
                {loadingHistory ? <Loader2 className="h-4 w-4 animate-spin" /> : <History className="h-4 w-4" />}
                {historyLoaded ? `历史已加载 ${historyItems.length} 条` : "继续查询历史库"}
              </Button>
              <Link
                href={`/research/stocks/${encodeURIComponent(query)}`}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-none bg-slate-950 px-4 text-sm font-medium text-white transition-colors hover:bg-slate-800"
              >
                <FileSearch className="h-4 w-4" />
                打开个股档案
              </Link>
            </div>
          </div>
        )}

        {query && !loadingHot && mergedItems.length === 0 && !error ? (
          <div className="py-10 text-center text-sm text-slate-500">
            近 7 天未找到相关智库信息，可继续查询历史库。
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {mergedItems.map((item) => (
              <article key={`${item.source}:${item.id}`} className="grid gap-4 py-5 md:grid-cols-[180px_minmax(0,1fr)]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="flex h-9 w-9 items-center justify-center border border-slate-200 bg-slate-50">
                      {item.channelIcon || item.channelName.slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-950">{item.channelName}</p>
                      <p className="text-xs text-slate-500">{formatTime(item.createdAt)}</p>
                    </div>
                  </div>
                  <span className="mt-3 inline-flex border border-slate-200 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    {item.source === "hot" ? "近 7 天" : "历史归档"}
                  </span>
                </div>

                <div className="min-w-0">
                  <div className="text-sm leading-7 text-slate-800">
                    <LinkifiedText text={clip(item.content)} />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {item.links.map((link, index) => (
                      <a
                        key={link.id || `${link.url}-${index}`}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                      >
                        <ExternalLink className="h-3 w-3" />
                        研报原文 {index + 1}
                      </a>
                    ))}
                    {item.source === "hot" && (
                      <Link
                        href={`/content/${item.channelId}?messageId=${item.id}`}
                        className="inline-flex h-8 items-center gap-1 text-xs font-medium text-sky-800"
                      >
                        查看原消息
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
