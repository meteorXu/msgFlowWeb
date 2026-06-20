"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Loader2, Search } from "lucide-react";
import SaveImageButton from "@/components/save-image-button";
import { StockDiagnosisCard } from "@/components/stock-diagnosis-card";
import type { StockDiagnosis } from "@/lib/stock-diagnosis";

export default function StockDiagnosisPage() {
  const params = useParams();
  const router = useRouter();
  const stockName = decodeURIComponent(String(params.stockName ?? ""));
  const [data, setData] = useState<StockDiagnosis | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/stocks/${encodeURIComponent(stockName)}/diagnosis`);
        if (!res.ok) {
          const d = (await res.json().catch(() => null)) as { message?: string } | null;
          throw new Error(d?.message || (res.status === 401 ? "请先登录后查看" : "体检生成失败"));
        }
        const d = (await res.json()) as StockDiagnosis;
        if (!cancelled) setData(d);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "体检生成失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [stockName]);

  function search(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q.length >= 2) router.push(`/stock/${encodeURIComponent(q)}`);
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-5">
      <button
        onClick={() => router.push("/stock")}
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-sky-600"
      >
        <ArrowLeft className="h-4 w-4" /> 换一只票
      </button>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">AI 正在翻群里大佬怎么看「{stockName}」…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">{error}</div>
      )}

      {!loading && !error && data && (
        <>
          <StockDiagnosisCard data={data} />
          <div className="mt-4 flex items-center justify-center gap-3">
            <SaveImageButton targetId="stock-diagnosis-card" filename={`${stockName}-观点体检.png`} label="保存图片去分享" />
          </div>
        </>
      )}

      {/* 换票搜索 */}
      <form onSubmit={search} className="mt-8">
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2 shadow-sm">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入别的股票名,看大佬怎么看"
            className="flex-1 bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400"
          />
          <button type="submit" className="rounded-lg bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-700">
            体检
          </button>
        </div>
      </form>
    </div>
  );
}
