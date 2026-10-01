import type { HotThemes } from "@/lib/hot-themes";
import { formatZhCnDateTime } from "@/lib/format-utils";

/**
 * AI 今日题材「一图看懂」卡。user 前台风格。
 * desktop=true → 桌面版(更宽 + 题材双栏);默认 → 竖版手机卡(分享导出用)。
 */
const HEAT: Record<string, string> = {
  很热: "bg-rose-50 text-rose-600",
  较热: "bg-amber-50 text-amber-600",
  一般: "bg-slate-100 text-slate-500",
};

export function HotThemesCard({
  data,
  cardId = "hot-themes-card",
  desktop = false,
}: {
  data: HotThemes;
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
        <h2 className="text-lg font-bold text-slate-900">🔥 今日热门题材</h2>
        <p className="mt-0.5 text-xs text-slate-500">{data.date} · AI 一图看懂</p>
      </div>

      {data.themes.length > 0 ? (
        <ol className={desktop ? "grid grid-cols-2 gap-x-8 px-5 py-1" : "divide-y divide-gray-100"}>
          {data.themes.map((t, i) => (
            <li key={i} className={desktop ? "py-3.5" : "px-5 py-3.5"}>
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

        {/* 小红书分享提示 */}
        <div className="mt-3 rounded-md bg-gradient-to-r from-pink-50 to-purple-50 px-3 py-2 border border-pink-100">
          <p className="text-[11px] text-slate-600">
            💡 分享到小红书时记得加话题：
            <span className="font-mono text-pink-600"> #A股 #今日热点 #题材分析</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            更多题材深度解读 & 大V实时观点 👉 海鲸智库 · msgflow.vip
          </p>
        </div>
      </div>
    </div>
  );
}
