import type { KolCompareResult } from "@/lib/kol-compare";
import { formatZhCnDateTime } from "@/lib/format-utils";

const ATTITUDE_STYLE: Record<string, string> = {
  乐观: "bg-emerald-50 text-emerald-600",
  谨慎: "bg-amber-50 text-amber-600",
  中性: "bg-slate-100 text-slate-600",
  看空: "bg-rose-50 text-rose-600",
};

const ATTITUDE_EMOJI: Record<string, string> = {
  乐观: "📈",
  谨慎: "⚠️",
  中性: "➖",
  看空: "📉",
};

/**
 * KOL观点对比卡（展示组件）
 * desktop=true → 桌面版（更宽 + 双栏）；默认 → 竖版手机卡（分享导出用）
 */
export function KolCompareCard({
  data,
  cardId = "kol-compare-card",
  desktop = false,
}: {
  data: KolCompareResult;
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
      {/* 头部 */}
      <div className="bg-purple-50 px-5 py-4">
        <h2 className="text-lg font-bold text-slate-900">🎯 大V观点对比</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          {data.date} · {data.channelCount} 个KOL频道
        </p>
      </div>

      {/* 总体概况 */}
      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.summary}</p>
      </div>

      {/* 正文区 */}
      <div className={`px-5 pb-2 ${desktop ? "grid grid-cols-2 gap-x-8" : ""}`}>
        {/* 共识点 */}
        {data.consensus.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-emerald-600">
              ✅ 大家都在说
            </h3>
            <ul className="space-y-1.5">
              {data.consensus.map((c, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-emerald-500">·</span>
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 分歧点 */}
        {data.divergence.length > 0 && (
          <section className="pt-4">
            <h3 className="mb-2 text-xs font-bold tracking-wider text-rose-600">⚡ 观点分歧</h3>
            <ul className="space-y-1.5">
              {data.divergence.map((d, i) => (
                <li key={i} className="flex gap-2 text-sm leading-6 text-slate-700">
                  <span className="text-rose-500">·</span>
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 各KOL观点 */}
        {data.kolViews.length > 0 && (
          <section className={`pt-4 ${desktop ? "col-span-2" : ""}`}>
            <h3 className="mb-3 text-xs font-bold tracking-wider text-slate-400">各路大V怎么看</h3>
            <div className="space-y-3">
              {data.kolViews.map((kv, i) => (
                <div key={i} className="rounded-lg border border-gray-100 bg-slate-50 p-3">
                  <div className="mb-1.5 flex items-center gap-2">
                    <span className="rounded bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
                      {kv.channelName}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ATTITUDE_STYLE[kv.attitude] || ATTITUDE_STYLE["中性"]}`}
                    >
                      {ATTITUDE_EMOJI[kv.attitude] || "➖"} {kv.attitude}
                    </span>
                  </div>
                  <p className="text-sm leading-6 text-slate-700">{kv.coreView}</p>
                  <p className="mt-1 text-[10px] text-slate-400">
                    {kv.sourceMessageCount} 条消息 · {kv.inputTokens.toLocaleString()} tokens
                  </p>
                  {kv.evidence.length > 0 && (
                    <details className="mt-2 border-t border-slate-200 pt-2">
                      <summary className="cursor-pointer text-xs font-medium text-slate-500">
                        原始消息依据（{kv.evidence.length}）
                      </summary>
                      <ul className="mt-2 space-y-2">
                        {kv.evidence.map((item) => (
                          <li key={item.messageId} className="text-xs leading-5 text-slate-600">
                            <p className="break-all text-[10px] text-slate-400">
                              {formatZhCnDateTime(item.createdAt, {
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                                hour12: false,
                              })}{" "}
                              · {item.messageId}
                            </p>
                            <p>{item.quote}</p>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* 脚注 */}
      <div className="mt-2 border-t border-gray-100 bg-slate-50 px-5 py-3">
        <p className="text-[11px] text-slate-500">
          综合 {data.channelCount} 个订阅频道 · 截至 {asOf}
        </p>
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>

        {/* 小红书分享提示 */}
        <div className="mt-3 rounded-md bg-gradient-to-r from-pink-50 to-purple-50 px-3 py-2 border border-pink-100">
          <p className="text-[11px] text-slate-600">
            💡 分享到小红书时记得加话题：
            <span className="font-mono text-pink-600"> #A股 #投资笔记 #KOL观点</span>
          </p>
          <p className="mt-1 text-[10px] text-slate-500">
            查看12位大V的完整观点碰撞 👉 海鲸智库 · msgflow.vip
          </p>
        </div>
      </div>
    </div>
  );
}
