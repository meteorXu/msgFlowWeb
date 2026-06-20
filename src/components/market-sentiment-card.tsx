import type { MarketSentiment } from "@/lib/market-sentiment";

// 在卡片内自带 emoji 映射:客户端组件只能从服务端 lib 做 import type,
// 不能运行时 import(否则会把 prisma 等 node 依赖打进客户端包,next build 失败)。
const MOOD_EMOJI: Record<string, string> = {
  亢奋: "🤩", 偏暖: "🙂", 中性: "😐", 偏冷: "🥶", 谨慎: "😟", 分歧大: "🤔",
};
function sentimentEmoji(mood: string): string {
  return MOOD_EMOJI[mood] ?? "😐";
}

/** AI 情绪温度计卡(展示组件)。user 前台风格。根节点带 id 供截图分享。 */
export function MarketSentimentCard({ data, cardId = "market-sentiment-card" }: { data: MarketSentiment; cardId?: string }) {
  const asOf = data.asOf.replace("T", " ").slice(5, 16);
  return (
    <div id={cardId} className="mx-auto w-full max-w-md overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 bg-sky-50 px-5 py-4">
        <span className="text-3xl leading-none">{sentimentEmoji(data.mood)}</span>
        <div>
          <h2 className="text-lg font-bold text-slate-900">今日市场情绪 · {data.mood}</h2>
          <p className="mt-0.5 text-xs text-slate-500">{data.date}</p>
        </div>
      </div>

      {(data.up > 0 || data.down > 0) && (
        <div className="flex gap-3 px-5 pt-4">
          <div className="flex-1 rounded-lg bg-rose-50 px-3 py-2 text-center">
            <div className="text-lg font-bold tabular-nums text-rose-600">{data.up}</div>
            <div className="text-[11px] text-rose-500">上涨/涨停</div>
          </div>
          <div className="flex-1 rounded-lg bg-emerald-50 px-3 py-2 text-center">
            <div className="text-lg font-bold tabular-nums text-emerald-600">{data.down}</div>
            <div className="text-[11px] text-emerald-500">下跌/跌停</div>
          </div>
        </div>
      )}

      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.summary}</p>
      </div>

      {data.tips.length > 0 && (
        <div className="px-5 pt-4">
          <h3 className="mb-2 text-xs font-bold tracking-wider text-amber-600">🧭 给新手的提醒</h3>
          <ul className="space-y-1.5">
            {data.tips.map((t, i) => (
              <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                <span className="text-amber-500">·</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 border-t border-gray-100 bg-slate-50 px-5 py-3">
        <p className="text-[11px] text-slate-500">截至 {asOf}</p>
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
