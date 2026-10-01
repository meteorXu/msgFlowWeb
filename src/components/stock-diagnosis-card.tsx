import type { StockDiagnosis } from "@/lib/stock-diagnosis";
import { formatZhCnDateTime } from "@/lib/format-utils";

/**
 * 个股 AI 观点体检卡(展示组件)。user 前台风格。
 * desktop=true → 桌面版(更宽 + 正文双栏);默认 → 竖版手机卡(也是分享导出用的版本)。
 * 根节点带 id,供 SaveImageButton 截图分享。纯展示,无 hooks。
 */

const TEMP: Record<string, { emoji: string; bar: string; badge: string }> = {
  很热: { emoji: "🔥", bar: "bg-rose-400", badge: "bg-rose-50 text-rose-600" },
  偏热: { emoji: "🌡️", bar: "bg-amber-400", badge: "bg-amber-50 text-amber-600" },
  中性: { emoji: "☁️", bar: "bg-slate-400", badge: "bg-slate-100 text-slate-600" },
  偏冷: { emoji: "❄️", bar: "bg-sky-400", badge: "bg-sky-50 text-sky-600" },
  分歧大: { emoji: "⚖️", bar: "bg-violet-400", badge: "bg-violet-50 text-violet-600" },
};
const tempStyle = (t: string) => TEMP[t] ?? TEMP["中性"];

export function StockDiagnosisCard({
  data,
  cardId = "stock-diagnosis-card",
  desktop = false,
}: {
  data: StockDiagnosis;
  cardId?: string;
  desktop?: boolean;
}) {
  const t = tempStyle(data.temperature);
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
      {/* 头部 */}
      <div className="px-5 pt-5">
        <div className="flex items-center justify-between">
          <h2 className={`font-bold tracking-tight text-slate-900 ${desktop ? "text-2xl" : "text-xl"}`}>{data.stockName}</h2>
          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold ${t.badge}`}>
            {t.emoji} 观点温度 · {data.temperature}
          </span>
        </div>
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div className={`h-full rounded-full ${t.bar}`} style={{ width: `${data.temperatureScore}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-slate-400">
            <span>冷清</span>
            <span className="font-semibold text-slate-500">{data.temperatureScore}</span>
            <span>火热</span>
          </div>
        </div>
        <p className="mt-4 font-serif-cn text-[15px] leading-7 text-slate-800">{data.summary}</p>
      </div>

      {/* 正文区:桌面双栏,手机单栏 */}
      <div className={`px-5 pb-5 pt-1 ${desktop ? "grid grid-cols-2 gap-x-8" : ""}`}>
        {data.kolViews.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-400">大佬怎么看</h3>
            <ul className="space-y-2">
              {data.kolViews.map((v, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6">
                  <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{v.who}</span>
                  <span className="text-slate-700">{v.view}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.bullPoints.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-emerald-600">👍 提到的看好理由</h3>
            <ul className="space-y-1.5">
              {data.bullPoints.map((p, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-emerald-500">·</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {data.bearPoints.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-rose-600">⚠️ 风险与分歧</h3>
            <ul className="space-y-1.5">
              {data.bearPoints.map((p, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-rose-500">·</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* 脚注 */}
      <div className="border-t border-gray-100 bg-slate-50 px-5 py-3">
        {data.mentionCount > 0 && (
          <p className="text-[11px] text-slate-500">
            综合近 7 天 {data.channels.length} 个频道 · {data.mentionCount} 条讨论 · 截至 {asOf}
          </p>
        )}
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>

        {/* 小红书分享提示 */}
        <div className="mt-3 rounded-md bg-gradient-to-r from-pink-50 to-purple-50 px-3 py-2 border border-pink-100">
          <p className="text-[11px] text-slate-600">
            💡 分享到小红书时记得加话题：
            <span className="font-mono text-pink-600"> #A股 #{data.stockName} #个股分析</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            想看更多专业大V实时观点？👉 海鲸智库 · msgflow.vip
          </p>
        </div>
      </div>
    </div>
  );
}
