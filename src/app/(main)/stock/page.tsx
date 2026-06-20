"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

const EXAMPLES = ["宁德时代", "贵州茅台", "中际旭创", "寒武纪", "比亚迪", "立讯精密"];

export default function StockSearchPage() {
  const router = useRouter();
  const [query, setQuery] = useState("");

  function go(name: string) {
    const q = name.trim();
    if (q.length >= 2) router.push(`/stock/${encodeURIComponent(q)}`);
  }

  return (
    <div className="mx-auto w-full max-w-md bg-paper px-4 py-10 text-ink">
      <header className="border-b-2 border-ink pb-4">
        <div className="flex items-baseline gap-2">
          <span className="font-display text-lg font-black italic leading-none text-ft-red">§</span>
          <h1 className="font-serif-cn text-3xl font-black tracking-tight">个股观点体检</h1>
        </div>
        <p className="mt-2 font-serif-cn text-sm leading-6 text-ink-mute">
          输入你手里的票,AI 把几十个一线大佬 / 机构群里最近怎么看它,提炼成一张人话体检卡。
        </p>
      </header>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          go(query);
        }}
        className="mt-6"
      >
        <div className="flex items-center gap-2 border border-ink bg-paper px-4 py-2.5 focus-within:ring-2 focus-within:ring-ft-red/30">
          <Search className="h-5 w-5 text-ink-pale" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入股票名,如 宁德时代"
            className="flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-pale"
          />
          <button
            type="submit"
            className="bg-ink px-4 py-1.5 text-sm font-medium text-paper hover:bg-ink-soft"
          >
            体检
          </button>
        </div>
      </form>

      <div className="mt-6">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-ink-pale">大家都在查</p>
        <div className="flex flex-wrap gap-2">
          {EXAMPLES.map((name) => (
            <button
              key={name}
              onClick={() => go(name)}
              className="border border-ink/25 px-3 py-1.5 text-sm text-ink-soft hover:border-ft-red hover:text-ft-red"
            >
              {name}
            </button>
          ))}
        </div>
      </div>

      <p className="mt-8 text-center text-[11px] leading-5 text-ink-pale">
        仅聚合呈现各 KOL / 机构公开观点,不构成任何投资建议。市场有风险,决策需独立判断。
      </p>
    </div>
  );
}
