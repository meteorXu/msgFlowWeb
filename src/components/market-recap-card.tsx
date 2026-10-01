import type { MarketRecap } from "@/lib/market-recap";
import { formatZhCnDateTime } from "@/lib/format-utils";

/**
 * AI 盘后复盘卡(展示组件)。user 前台风格。
 * desktop=true → 桌面版(更宽 + 正文双栏);默认 → 竖版手机卡(分享导出用)。
 */
export function MarketRecapCard({
  data,
  cardId = "market-recap-card",
  desktop = false,
}: {
  data: MarketRecap;
  cardId?: string;
  desktop?: boolean;
}) {
  const asOf = formatZhCnDateTime(data.asOf, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return (
    <div
      id={cardId}
      className={`mx-auto w-full overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm ${desktop ? "max-w-2xl" : "max-w-md"}`}
    >
      <div className="bg-sky-50 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">📊 今日盘后复盘</h2>
        <p className="mt-0.5 text-xs text-slate-500">{data.date} · AI 聚合各群盘面</p>
      </div>

      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.overview}</p>
      </div>

      <div className={`px-5 pb-2 ${desktop ? "grid grid-cols-2 gap-x-8" : ""}`}>
        {data.sectors.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-400">板块风向</h3>
            <ul className="space-y-2">
              {data.sectors.map((s, i) => (
                <li key={i} className="text-sm leading-6">
                  <span className="mr-2 rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{s.name}</span>
                  <span className="text-slate-700">{s.why}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.tomorrow.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-emerald-600">👀 明天看点</h3>
            <ul className="space-y-1.5">
              {data.tomorrow.map((p, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-emerald-500">·</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.risks.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-rose-600">⚠️ 风险提示</h3>
            <ul className="space-y-1.5">
              {data.risks.map((p, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-rose-500">·</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="mt-2 border-t border-gray-100 bg-slate-50 px-5 py-3">
        {data.messageCount > 0 && <p className="text-[11px] text-slate-500">综合今日 {data.messageCount} 条盘面讨论 · 截至 {asOf}</p>}
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>

        {/* 小红书分享提示 */}
        <div className="mt-3 rounded-md bg-gradient-to-r from-pink-50 to-purple-50 px-3 py-2 border border-pink-100">
          <p className="text-[11px] text-slate-600">
            💡 分享到小红书时记得加话题：
            <span className="font-mono text-pink-600"> #A股 #投资笔记 #盘后复盘</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            完整复盘 & 12位大V明日策略 👉 海鲸智库 · msgflow.vip
          </p>
        </div>
      </div>
    </div>
  );
}
