import type { StockDiagnosis } from "@/lib/stock-diagnosis";

/**
 * 个股 AI 观点体检卡(展示组件)。
 * user 前台风格:白卡 + border-gray-200 + rounded-xl + sky 强调 + slate 文字
 * (与 /zhibojian 等前台页一致;不用 admin 的报纸风)。
 * 根节点带 id,供 SaveImageButton 截图分享。纯展示,无 hooks。
 */

const TEMP: Record<string, { emoji: string; tone: string; bar: string; badge: string }> = {
  很热: { emoji: "🔥", tone: "rose", bar: "bg-rose-400", badge: "bg-rose-50 text-rose-600" },
  偏热: { emoji: "🌡️", tone: "amber", bar: "bg-amber-400", badge: "bg-amber-50 text-amber-600" },
  中性: { emoji: "☁️", tone: "slate", bar: "bg-slate-400", badge: "bg-slate-100 text-slate-600" },
  偏冷: { emoji: "❄️", tone: "sky", bar: "bg-sky-400", badge: "bg-sky-50 text-sky-600" },
  分歧大: { emoji: "⚖️", tone: "violet", bar: "bg-violet-400", badge: "bg-violet-50 text-violet-600" },
};

function tempStyle(t: string) {
  return TEMP[t] ?? TEMP["中性"];
}

export function StockDiagnosisCard({
  data,
  cardId = "stock-diagnosis-card",
}: {
  data: StockDiagnosis;
  cardId?: string;
}) {
  const t = tempStyle(data.temperature);
  const asOf = data.asOf.replace("T", " ").slice(5, 16);

  return (
    <div
      id={cardId}
      className="mx-auto w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
    >
      {/* 头部 */}
      <div className="px-5 pt-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold tracking-tight text-slate-900">{data.stockName}</h2>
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
      </div>

      {/* 一句话 */}
      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.summary}</p>
      </div>

      {/* 大佬怎么看 */}
      {data.kolViews.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-slate-400">大佬怎么看</h3>
          <ul className="space-y-2">
            {data.kolViews.map((v, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6">
                <span className="shrink-0 rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{v.who}</span>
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

      {/* 脚注 + 免责 + 品牌 */}
      <div className="mt-4 border-t border-gray-100 bg-slate-50 px-5 py-3">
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
