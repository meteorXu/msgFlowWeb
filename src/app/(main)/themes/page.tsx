"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import SaveImageButton from "@/components/save-image-button";
import { HotThemesCard } from "@/components/hot-themes-card";
import type { HotThemes } from "@/lib/hot-themes";

export default function ThemesPage() {
  const [data, setData] = useState<HotThemes | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/themes/today");
        if (!res.ok) throw new Error(res.status === 401 ? "请先登录后查看" : "题材生成失败");
        const d = (await res.json()) as HotThemes;
        if (!cancelled) setData(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "题材生成失败");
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
        <h1 className="text-xl font-bold text-slate-900">今日题材</h1>
        <p className="mt-1 text-sm text-slate-500">AI 把今天各群最热的题材,一图讲清楚</p>
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">AI 正在归纳今天的热门题材…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">{error}</div>
      )}

      {!loading && !error && data && (
        <>
          <HotThemesCard data={data} />
          <div className="mt-4 flex items-center justify-center">
            <SaveImageButton targetId="hot-themes-card" filename={`${data.date}-今日题材.png`} label="保存图片去分享" />
          </div>
        </>
      )}
    </div>
  );
}
