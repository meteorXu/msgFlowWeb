import type { MarketRecap } from "@/lib/market-recap";

/**
 * AI 盘后复盘卡(展示组件)。user 前台风格(白卡/slate/sky/圆角)。
 * 根节点带 id 供 SaveImageButton 截图分享。纯展示。
 */
export function MarketRecapCard({
  data,
  cardId = "market-recap-card",
}: {
  data: MarketRecap;
  cardId?: string;
}) {
  const asOf = data.asOf.replace("T", " ").slice(5, 16);
  return (
    <div
      id={cardId}
      className="mx-auto w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
    >
      <div className="flex items-center justify-between bg-sky-50 px-5 py-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">📊 今日盘后复盘</h2>
          <p className="mt-0.5 text-xs text-slate-500">{data.date} · AI 聚合各群盘面</p>
        </div>
      </div>

      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.overview}</p>
      </div>

      {data.sectors.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-400">板块风向</h3>
          <ul className="space-y-2">
            {data.sectors.map((s, i) => (
              <li key={i} className="text-sm leading-6">
                <span className="mr-2 rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{s.name}</span>
                <span className="text-slate-700">{s.why}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.tomorrow.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-emerald-600">👀 明天看点</h3>
          <ul className="space-y-1.5">
            {data.tomorrow.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                <span className="text-emerald-500">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {data.risks.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-rose-600">⚠️ 风险提示</h3>
          <ul className="space-y-1.5">
            {data.risks.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                <span className="text-rose-500">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 border-t border-gray-100 bg-slate-50 px-5 py-3">
        {data.messageCount > 0 && (
          <p className="text-[11px] text-slate-500">综合今日 {data.messageCount} 条盘面讨论 · 截至 {asOf}</p>
        )}
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
