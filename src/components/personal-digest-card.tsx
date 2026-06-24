import type { PersonalDigest } from "@/lib/personal-digest";
import { formatZhCnDateTime } from "@/lib/format-utils";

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
          {data.channels.map((c, i) => (
            <li key={i} className={desktop ? "py-3" : "border-t border-gray-100 px-5 py-3 first:border-t-0"}>
              <span className="rounded bg-sky-50 px-1.5 py-0.5 text-xs font-medium text-sky-700">{c.name}</span>
              <p className="mt-1.5 text-sm leading-6 text-slate-700">{c.summary}</p>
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
