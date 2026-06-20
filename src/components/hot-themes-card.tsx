import type { HotThemes } from "@/lib/hot-themes";

/**
 * AI 今日题材「一图看懂」卡(展示组件)。user 前台风格。根节点带 id 供截图分享。
 */
const HEAT: Record<string, string> = {
  很热: "bg-rose-50 text-rose-600",
  较热: "bg-amber-50 text-amber-600",
  一般: "bg-slate-100 text-slate-500",
};

export function HotThemesCard({ data, cardId = "hot-themes-card" }: { data: HotThemes; cardId?: string }) {
  const asOf = data.asOf.replace("T", " ").slice(5, 16);
  return (
    <div id={cardId} className="mx-auto w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="bg-sky-50 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">🔥 今日热门题材</h2>
        <p className="mt-0.5 text-xs text-slate-500">{data.date} · AI 一图看懂</p>
      </div>

      {data.themes.length > 0 ? (
        <ol className="divide-y divide-gray-100">
          {data.themes.map((t, i) => (
            <li key={i} className="px-5 py-3.5">
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-400">{i + 1}</span>
                <span className="text-[15px] font-bold text-slate-900">{t.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${HEAT[t.heat] ?? HEAT["一般"]}`}>
                  {t.heat}
                </span>
              </div>
              <p className="mt-1 text-sm leading-6 text-slate-700">{t.explain}</p>
              {t.stocks.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {t.stocks.map((s, j) => (
                    <span key={j} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                      {s}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-5 py-8 text-center text-sm text-slate-400">今天各群讨论较少,暂未提炼出热门题材。</p>
      )}

      <div className="border-t border-gray-100 bg-slate-50 px-5 py-3">
        {data.messageCount > 0 && <p className="text-[11px] text-slate-500">综合今日 {data.messageCount} 条讨论 · 截至 {asOf}</p>}
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
