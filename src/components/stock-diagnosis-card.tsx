import type { StockDiagnosis } from "@/lib/stock-diagnosis";

/**
 * 个股 AI 观点体检卡(展示组件)。
 * 小红书笔记风:温度头图 + 一句话 + 大佬怎么看 + 看好 / 风险 + 免责水印。
 * 根节点带 id,供 SaveImageButton 截图分享。纯展示,无 hooks。
 */

const TEMP_STYLE: Record<string, { emoji: string; from: string; to: string }> = {
  很热: { emoji: "🔥", from: "from-rose-500", to: "to-orange-500" },
  偏热: { emoji: "🌡️", from: "from-orange-400", to: "to-amber-500" },
  中性: { emoji: "☁️", from: "from-slate-400", to: "to-slate-500" },
  偏冷: { emoji: "❄️", from: "from-sky-400", to: "to-cyan-500" },
  分歧大: { emoji: "⚔️", from: "from-violet-500", to: "to-fuchsia-500" },
};

function tempStyle(t: string) {
  return TEMP_STYLE[t] ?? TEMP_STYLE["中性"];
}

export function StockDiagnosisCard({
  data,
  cardId = "stock-diagnosis-card",
}: {
  data: StockDiagnosis;
  cardId?: string;
}) {
  const ts = tempStyle(data.temperature);
  const asOf = data.asOf.replace("T", " ").slice(5, 16);

  return (
    <div
      id={cardId}
      className="mx-auto w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200"
    >
      {/* 温度头图 */}
      <div className={`bg-gradient-to-br ${ts.from} ${ts.to} px-5 pb-4 pt-5 text-white`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-2xl leading-none">{ts.emoji}</span>
            <span className="text-xl font-bold tracking-tight">{data.stockName}</span>
          </div>
          <span className="rounded-full bg-white/25 px-2.5 py-1 text-xs font-semibold backdrop-blur">
            观点温度 · {data.temperature}
          </span>
        </div>
        <div className="mt-3">
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/30">
            <div className="h-full rounded-full bg-white" style={{ width: `${data.temperatureScore}%` }} />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-white/80">
            <span>冷清</span>
            <span className="font-semibold text-white">{data.temperatureScore}</span>
            <span>火热</span>
          </div>
        </div>
      </div>

      {/* 一句话总结 */}
      <div className="px-5 pt-4">
        <p className="text-[15px] leading-7 text-slate-800">{data.summary}</p>
      </div>

      {/* 大佬怎么看 */}
      {data.kolViews.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-400">大佬怎么看</h3>
          <ul className="space-y-2">
            {data.kolViews.map((v, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6">
                <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                  {v.who}
                </span>
                <span className="text-slate-700">{v.view}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 看好的理由 */}
      {data.bullPoints.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-emerald-600">👍 提到的看好理由</h3>
          <ul className="space-y-1.5">
            {data.bullPoints.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                <span className="text-emerald-500">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 风险与分歧 */}
      {data.bearPoints.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-rose-600">⚠️ 风险与分歧</h3>
          <ul className="space-y-1.5">
            {data.bearPoints.map((p, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                <span className="text-rose-500">·</span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* 数据脚注 + 免责 + 品牌 */}
      <div className="mt-4 border-t border-slate-100 bg-slate-50 px-5 py-3">
        {data.mentionCount > 0 && (
          <p className="text-[11px] text-slate-500">
            综合近 7 天 {data.channels.length} 个频道 · {data.mentionCount} 条讨论 · 截至 {asOf}
          </p>
        )}
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
