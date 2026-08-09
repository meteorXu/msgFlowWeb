"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Building2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export default function ResearchStockQuickEntry({ className }: { className?: string }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const stockName = query.trim();
    if (stockName.length < 2) {
      setError("请输入至少 2 个字符的个股名称或关键词");
      return;
    }
    router.push(`/research/stocks/${encodeURIComponent(stockName)}`);
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={cn("rounded-lg border border-slate-200 bg-white/88 p-3 shadow-sm backdrop-blur", className)}
    >
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-sky-700">
        <Building2 className="h-3.5 w-3.5" />
        Stock Dossier
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (error) setError("");
            }}
            placeholder="输入个股名称，例如：中际旭创、贵州茅台"
            className="h-10 rounded-md border-slate-300 bg-white pl-10"
          />
        </div>
        <Button type="submit" className="h-10 rounded-md bg-slate-950 px-4 hover:bg-slate-800">
          打开个股档案
          <ArrowRight className="h-4 w-4" />
        </Button>
      </div>
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      <p className="mt-2 text-xs leading-5 text-slate-500">
        一级直达入口：直接进入个股档案页，自动抽取研报、机构观点、催化、风险与反证，沉淀事实账本。
      </p>
    </form>
  );
}
