"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Loader2, Network, Sparkles } from "lucide-react";
import type {
  ResearchChannelDigest,
  ResearchChannelDigestList,
  ResearchDigestChannelRef,
} from "@/lib/research-channel-digest";

interface Row extends ResearchDigestChannelRef {
  summary?: string;
  loading: boolean;
  loaded: boolean;
}

const CONCURRENCY = 4;

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let i = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      await worker(items[i++]);
    }
  });
  await Promise.all(runners);
}

export default function ResearchChannelDigestPanel() {
  const [windowLabel, setWindowLabel] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [activated, setActivated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setListLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/research/channel-digests");
        if (!res.ok) throw new Error(res.status === 403 ? "VIP only" : "暂时无法读取");
        const list = (await res.json()) as ResearchChannelDigestList;
        if (cancelled) return;
        setWindowLabel(`${list.windowStartLabel} - ${list.windowEndLabel}`);
        setRows(list.channels.map((channel) => ({ ...channel, loading: false, loaded: false })));
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "暂时无法读取");
        }
      } finally {
        if (!cancelled) setListLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadSummaries() {
    if (activated || summaryLoading || rows.length === 0) return;
    setActivated(true);
    setSummaryLoading(true);
    setRows((prev) => prev.map((row) => ({ ...row, loading: true })));
    try {
      await runPool(rows, CONCURRENCY, async (channel) => {
        let summary: string | undefined;
        try {
          const res = await fetch(`/api/research/channel-digest/${channel.channelId}`);
          if (res.ok) {
            const digest = (await res.json()) as ResearchChannelDigest;
            if (digest.found && digest.summary) summary = digest.summary;
          }
        } catch {
          // Single-channel failures should not block the rest of the panel.
        }

        setRows((prev) =>
          prev.map((row) =>
            row.channelId === channel.channelId
              ? { ...row, loading: false, loaded: true, summary }
              : row,
          ),
        );
      });
    } finally {
      setSummaryLoading(false);
    }
  }

  const total = rows.length;
  const done = rows.filter((row) => row.loaded).length;
  const allDone = activated && total > 0 && done === total;
  const remaining = Math.max(total - done, 0);

  return (
    <Card className="overflow-hidden border-slate-200 shadow-sm">
      <CardHeader className="border-b border-slate-200 bg-[linear-gradient(135deg,#f8fafc_0%,#ffffff_48%,#eff6ff_100%)] pb-4 pt-5 dark:bg-[linear-gradient(135deg,rgba(30,41,59,0.80)_0%,rgba(23,23,23,0.96)_48%,rgba(12,74,110,0.22)_100%)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              <Network className="h-4 w-4" />
              Per-Source Brief
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">分频道摘要</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              每个研究信源单独提炼近 24 小时重点。这里只保留快速浏览，单频道详细总结入口放在下方“原始信源底稿”卡片里。
            </p>
          </div>
          {!listLoading && !error && total > 0 && activated && (
            <div className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-primary/25 bg-white/80 px-3.5 text-sm font-medium text-primary shadow-sm">
              {allDone ? (
                `${total} 个信源已完成`
              ) : (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {done}/{total}
                </>
              )}
            </div>
          )}
        </div>
        {windowLabel && (
          <p className="mt-3 text-[11px] text-muted-foreground">覆盖窗口 {windowLabel}</p>
        )}
      </CardHeader>

      <CardContent className="bg-[linear-gradient(180deg,#ffffff_0%,#f8fafc_100%)] py-4 dark:bg-[linear-gradient(180deg,rgba(23,23,23,0.98)_0%,rgba(30,41,59,0.72)_100%)]">
        {listLoading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在整理研究信源
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-muted-foreground">{error}</p>
        ) : total === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">近 24 小时研究频道暂无新内容。</p>
        ) : (
          <div className="space-y-3">
            {!activated && (
              <div className="rounded-md border border-sky-200/80 bg-[linear-gradient(135deg,rgba(239,246,255,0.95),rgba(255,255,255,0.98),rgba(245,158,11,0.08))] p-4 shadow-sm dark:bg-[linear-gradient(135deg,rgba(12,74,110,0.28),rgba(23,23,23,0.96),rgba(120,53,15,0.14))]">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-sky-700">
                      <Sparkles className="h-3.5 w-3.5" />
                      On-demand Summary
                    </div>
                    <p className="mt-2 text-sm leading-6 text-slate-700">
                      已找到 {total} 个近 24 小时有更新的研究信源。点击后系统会逐个生成分频道摘要，先出先看。
                    </p>
                  </div>
                  <Button
                    onClick={loadSummaries}
                    size="lg"
                    className="h-10 min-w-[176px] rounded-md bg-sky-700 px-4 text-sm font-semibold text-white shadow-[0_10px_24px_-14px_rgba(3,105,161,0.85)] hover:bg-sky-800"
                  >
                    <Sparkles className="h-4 w-4" />
                    生成分频道摘要
                  </Button>
                </div>
              </div>
            )}

            {activated && (
              <div className="rounded-md border border-slate-200 bg-white/90 px-3.5 py-3">
                <div className="flex items-center gap-2 text-sm font-medium text-sky-700">
                  {summaryLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  {summaryLoading ? `正在生成 ${done}/${total}` : `已完成 ${done}/${total}`}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {rows.map((row) => (
                    <span
                      key={row.channelId}
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${
                        row.loading
                          ? "bg-sky-50 text-sky-600"
                          : row.loaded && row.summary
                            ? "bg-emerald-50 text-emerald-700"
                            : row.loaded
                              ? "bg-slate-100 text-slate-500"
                              : "bg-white text-slate-400"
                      }`}
                    >
                      {row.loading && <Loader2 className="h-3 w-3 animate-spin" />}
                      {row.name}
                    </span>
                  ))}
                </div>
                {remaining > 0 && (
                  <p className="mt-2 text-[11px] text-muted-foreground">剩余 {remaining} 个信源等待生成。</p>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              {rows.map((row) => (
                <div
                  key={row.channelId}
                  className="grid gap-2 rounded-md border border-slate-200 bg-white px-3.5 py-3 sm:grid-cols-[9rem_1fr] sm:gap-4"
                >
                  <div className="flex items-center gap-2 sm:items-start">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-sm font-semibold">
                      {row.icon || row.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-sky-800">{row.name}</div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">{row.count} 条</div>
                    </div>
                  </div>
                  <div className="min-w-0 self-center text-sm leading-6 text-slate-700">
                    {!activated ? (
                      <span className="text-slate-400">点击上方按钮后生成该信源摘要。</span>
                    ) : row.loading ? (
                      <span className="inline-flex items-center gap-1.5 text-slate-400">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        总结中...
                      </span>
                    ) : row.summary ? (
                      row.summary
                    ) : (
                      <span className="text-slate-400">该信源近 24 小时有效内容较少，暂未形成摘要。</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="mt-4 text-[11px] leading-5 text-muted-foreground">
          仅聚合呈现各信源公开观点，不构成任何投资建议。调研与渠道口径仍需和公开数据交叉验证。
        </p>
      </CardContent>
    </Card>
  );
}
