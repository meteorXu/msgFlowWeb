"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { KolCompareCard } from "@/components/kol-compare-card";
import type { KolCompareResult } from "@/lib/kol-compare";

export default function KolComparePage() {
  const [data, setData] = useState<KolCompareResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/kol-compare");
        if (!res.ok) {
          throw new Error(res.status === 401 ? "请先登录后查看" : "观点对比生成失败");
        }
        const d = (await res.json()) as KolCompareResult;
        if (!cancelled) setData(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "观点对比生成失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 md:max-w-3xl">
      <div className="mb-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">大V观点对比</h1>
        <p className="mt-1 text-sm text-slate-500">
          AI 把你订阅的各路KOL今天核心观点对比分析
        </p>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">AI 正在对比各路大V的观点…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">
          {error}
        </div>
      )}

      {!loading && !error && data && (
        <ShareableCardView
          renderCard={({ cardId, desktop }) => (
            <KolCompareCard data={data} cardId={cardId} desktop={desktop} />
          )}
          shareFilename={`${data.date}-大V观点对比.png`}
        />
      )}
    </div>
  );
}
