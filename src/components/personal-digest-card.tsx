import type { PersonalDigest } from "@/lib/personal-digest";
import type { DigestAttitude } from "@/lib/personal-digest-prompt";
import { formatZhCnDateTime } from "@/lib/format-utils";

const ATTITUDE_STYLE: Record<DigestAttitude, string> = {
  乐观: "bg-emerald-50 text-emerald-600",
  谨慎: "bg-amber-50 text-amber-600",
  中性: "bg-slate-100 text-slate-600",
  看空: "bg-rose-50 text-rose-600",
};

/**
 * AI 个性化早晚报卡。user 前台风格。
 * desktop=true → 桌面版(更宽 + 频道双栏);默认 → 竖版手机卡(分享导出用)。
 */
export function PersonalDigestCard({
  data,
  cardId = "personal-digest-card",
  desktop = false,
}: {
  data: PersonalDigest;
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
        <h2 className="text-lg font-bold text-slate-900">📩 你的贴身简报</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          {data.date} · {data.windowLabel} · 基于你订阅的 {data.subscribedCount} 个频道
        </p>
      </div>

      <div className="px-5 pt-4">
        <p className="font-serif-cn text-[15px] leading-7 text-slate-800">{data.overall}</p>
      </div>

      {data.channels.length > 0 && (
        <ul className={desktop ? "grid grid-cols-2 gap-x-8 px-5 pt-2" : ""}>
          {data.channels.map((channel) => (
            <li key={channel.channelId} className={desktop ? "py-3" : "border-t border-gray-100 px-5 py-3 first:border-t-0"}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{channel.name}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ATTITUDE_STYLE[channel.attitude]}`}>
                  {channel.attitude}
                </span>
              </div>
              <p className="mt-1.5 text-sm leading-6 text-slate-700">{channel.coreView}</p>
              <p className="mt-1 text-[10px] text-slate-400">
                {channel.sourceMessageCount} 条消息 · {channel.inputTokens.toLocaleString()} tokens
              </p>
              {channel.evidence.length > 0 && (
                <details className="mt-2 border-t border-slate-200 pt-2">
                  <summary className="cursor-pointer text-xs font-medium text-slate-500">
                    原文依据（{channel.evidence.length}）
                  </summary>
                  <ul className="mt-2 space-y-2">
                    {channel.evidence.map((item) => (
                      <li key={item.messageId} className="text-xs leading-5 text-slate-600">
                        <p className="break-all text-[10px] text-slate-400">
                          {formatZhCnDateTime(item.createdAt, {
                            month: "2-digit",
                            day: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: false,
                          })} · {item.messageId}
                        </p>
                        <p>{item.quote}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2 border-t border-gray-100 bg-slate-50 px-5 py-3">
        <p className="text-[11px] text-slate-500">截至 {asOf}</p>
        <p className="mt-1.5 text-[10px] leading-4 text-slate-400">{data.disclaimer}</p>
        <p className="mt-1.5 text-[11px] font-semibold text-slate-500">海鲸 · msgflow.vip</p>
      </div>
    </div>
  );
}
