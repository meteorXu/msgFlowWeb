"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import SaveImageButton from "@/components/save-image-button";
import { MarketRecapCard } from "@/components/market-recap-card";
import type { MarketRecap } from "@/lib/market-recap";

export default function RecapPage() {
  const [data, setData] = useState<MarketRecap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/recap/today");
        if (!res.ok) throw new Error(res.status === 401 ? "请先登录后查看" : "复盘生成失败");
        const d = (await res.json()) as MarketRecap;
        if (!cancelled) setData(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "复盘生成失败");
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
    <div className="mx-auto w-full max-w-md px-4 py-6">
      <div className="mb-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">盘后复盘</h1>
        <p className="mt-1 text-sm text-slate-500">AI 把今天各群盘面,复盘成一张人话卡片</p>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">AI 正在复盘今天的盘面…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">{error}</div>
      )}

      {!loading && !error && data && (
        <>
          <MarketRecapCard data={data} />
          <div className="mt-4 flex items-center justify-center">
            <SaveImageButton targetId="market-recap-card" filename={`${data.date}-盘后复盘.png`} label="保存图片去分享" />
          </div>
        </>
      )}
    </div>
  );
}
