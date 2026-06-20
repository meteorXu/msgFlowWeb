"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Stethoscope } from "lucide-react";

const EXAMPLES = ["宁德时代", "贵州茅台", "中际旭创", "寒武纪", "比亚迪", "立讯精密"];

export default function StockSearchPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");

  function go(name: string) {
    const q = name.trim();
    if (q.length >= 2) router.push(`/stock/${encodeURIComponent(q)}`);
  }

  return (
    <div className="mx-auto w-full max-w-md px-4 py-10">
      <div className="text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
          <Stethoscope className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900">个股观点体检</h1>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          输入你手里的票,AI 把几十个一线大佬 / 机构群里最近怎么看它,提炼成一张人话体检卡。
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(query);
        }}
        className="mt-6"
      >
        <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 shadow-sm focus-within:border-sky-300 focus-within:ring-2 focus-within:ring-sky-500/20">
          <Search className="h-5 w-5 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入股票名,如 宁德时代"
            className="flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-400"
          />
          <button type="submit" className="rounded-lg bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-700">
            体检
          </button>
        </div>
      </form>

      <div className="mt-6">
        <p className="mb-2 text-xs text-slate-400">大家都在查</p>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((name) => (
            <button
              key={name}
              onClick={() => go(name)}
              className="rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm text-slate-600 hover:border-sky-300 hover:text-sky-600"
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-8 text-center text-[11px] leading-5 text-slate-400">
        仅聚合呈现各 KOL / 机构公开观点,不构成任何投资建议。市场有风险,决策需独立判断。
      </p>
    </div>
  );
}
