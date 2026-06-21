"use client";

import { useEffect, useState } from "react";
import { Loader2, Network } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import type {
  ResearchChannelDigestList,
  ResearchChannelDigest,
  ResearchDigestChannelRef,
} from "@/lib/research-channel-digest";

interface Row extends ResearchDigestChannelRef {
  summary?: string;
  loading: boolean;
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/research/channel-digests");
        if (!res.ok) throw new Error(res.status === 403 ? "VIP 专属" : "暂时无法读取");
        const list = (await res.json()) as ResearchChannelDigestList;
        if (cancelled) return;
        setWindowLabel(`${list.windowStartLabel} - ${list.windowEndLabel}`);
        setRows(list.channels.map((c) => ({ ...c, loading: true })));
        setLoading(false);

        await runPool(list.channels, CONCURRENCY, async (ch) => {
          let summary: string | undefined;
          try {
            const r = await fetch(`/api/research/channel-digest/${ch.channelId}`);
            if (r.ok) {
              const d = (await r.json()) as ResearchChannelDigest;
              if (d.found && d.summary) summary = d.summary;
            }
          } catch {
            /* 单频道失败不影响其他 */
          }
          if (cancelled) return;
          setRows((prev) =>
            prev.map((row) => (row.channelId === ch.channelId ? { ...row, loading: false, summary } : row)),
          );
        });
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "暂时无法读取");
          setLoading(false);
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const total = rows.length;
  const done = rows.filter((r) => !r.loading).length;
  const allDone = total > 0 && done === total;

  return (
    <Card className="overflow-hidden border-slate-200 shadow-sm">
      <CardHeader className="border-b border-slate-200 bg-[linear-gradient(135deg,#f8fafc_0%,#ffffff_48%,#eff6ff_100%)] pb-4 pt-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-primary">
              <Network className="h-4 w-4" />
              Per-Source Brief
            </div>
            <h2 className="text-xl font-semibold tracking-tight text-foreground sm:text-2xl">分频道摘要</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted-foreground">
              每个研究信源单独提炼近 24 小时重点,逐个异步生成,先出先看。
            </p>
          </div>
          {!loading && !error && total > 0 && (
            <div className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-primary/25 bg-white/80 px-3.5 text-sm font-medium text-primary shadow-sm">
              {allDone ? `${total} 个信源` : (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> {done}/{total}
                </>
              )}
            </div>
          )}
        </div>
        {windowLabel && (
          <p className="mt-3 text-[11px] text-muted-foreground">覆盖窗口 {windowLabel}</p>
        )}
      </CardHeader>

      <CardContent className="bg-[linear-gradient(180deg,#ffffff_0%,#f8fafc_100%)] py-4">
        {loading ? (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在整理研究信源
          </div>
        ) : error ? (
          <p className="py-6 text-sm text-muted-foreground">{error}</p>
        ) : total === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">近 24 小时研究频道暂无新内容。</p>
        ) : (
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
                  {row.loading ? (
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> 总结中…
                    </span>
                  ) : row.summary ? (
                    row.summary
                  ) : (
                    <span className="text-slate-400">该信源近 24h 内容不多,暂无摘要。</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <p className="mt-4 text-[11px] leading-5 text-muted-foreground">
          仅聚合呈现各信源公开观点,不构成任何投资建议;调研/渠道口径需与公开数据交叉验证。
        </p>
      </CardContent>
    </Card>
  );
}
