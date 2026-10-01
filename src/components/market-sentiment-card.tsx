import type { MarketSentiment } from "@/lib/market-sentiment";
import { formatZhCnDateTime } from "@/lib/format-utils";

// 客户端组件只能 import type 服务端 lib(含 prisma),emoji 映射内联在此。
const MOOD_EMOJI: Record<string, string> = {
  亢奋: "🤩", 偏暖: "🙂", 中性: "😐", 偏冷: "🥶", 谨慎: "😟", 分歧大: "🤔",
};
const sentimentEmoji = (mood: string) => MOOD_EMOJI[mood] ?? "😐";

/**
 * AI 情绪温度计卡。user 前台风格。
 * desktop=true → 桌面版(更宽 + 概况/提醒双栏);默认 → 竖版手机卡(分享导出用)。
 */
export function MarketSentimentCard({
  data,
  cardId = "market-sentiment-card",
  desktop = false,
}: {
  data: MarketSentiment;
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

      <div className={`px-5 pb-2 ${desktop ? "grid grid-cols-2 gap-x-8" : ""}`}>
        <section className="pt-4">
          <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.summary}</p>
        </section>
        {data.tips.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-amber-600">🧭 给新手的提醒</h3>
            <ul className="space-y-1.5">
              {data.tips.map((t, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-amber-500">·</span>
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <div className="mt-2 border-t border-gray-100 bg-slate-50 px-5 py-3">
        <p className="text-[11px] text-slate-500">截至 {asOf}</p>
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>

        {/* 小红书分享提示 */}
        <div className="mt-3 rounded-md bg-gradient-to-r from-pink-50 to-purple-50 px-3 py-2 border border-pink-100">
          <p className="text-[11px] text-slate-600">
            💡 分享到小红书时记得加话题：
            <span className="font-mono text-pink-600"> #A股 #市场情绪 #投资心态</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            12位大V的市场判断 & 实时策略 👉 海鲸智库 · msgflow.vip
          </p>
        </div>
      </div>
    </div>
  );
}
