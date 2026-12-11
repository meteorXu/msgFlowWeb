"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { CalendarDays } from "lucide-react";

/**
 * 按交易日期回看。
 *
 * 每个交易日 09:00 的归档任务会把两个交易区间的证据落库，
 * 这里只列**真实交易日且有归档**的日期，不提供自由输入。
 *
 * 原生 date input 允许选周末和法定假日；即使把选项藏起来，
 * 直接拼 ?date= 仍能绕过前端。所以服务端会再校验一次，见
 * app/api/{intraday/signals,brief/plans,recap/daily}。
 */
export function TradingDatePicker({
  archivedDates,
  disabled = false,
}: {
  archivedDates?: string[];
  disabled?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const current = searchParams.get("date") ?? "";

  const go = (date: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (date) params.set("date", date);
    else params.delete("date");
    const query = params.toString();
    router.push(query ? `?${query}` : "?", { scroll: false });
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-ink-mute">
      <span className="inline-flex items-center gap-1">
        <CalendarDays className="h-3.5 w-3.5" />
        回看
      </span>
      <select
        aria-label="选择回看交易日"
        value={current}
        onChange={(event) => go(event.target.value)}
        disabled={disabled}
        className="rounded-md border border-ink/15 bg-white px-2 py-1 font-mono text-[11px] text-ink outline-none focus:border-teal-900 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <option value="">实时 / 最近交易日</option>
        {(archivedDates ?? []).map((date) => (
          <option key={date} value={date}>
            {date}
          </option>
        ))}
      </select>
      {current ? (
        <button
          type="button"
          onClick={() => {
            go("");
          }}
          className="rounded-md border border-ink/15 bg-white px-2 py-1 text-[11px] text-ink-mute transition hover:border-ink/30 hover:text-ink"
        >
          回到今天
        </button>
      ) : null}
      {!archivedDates || archivedDates.length === 0 ? (
        <span className="text-ink-mute">{disabled ? "交易日历暂不可用" : "暂无历史归档"}</span>
      ) : null}
    </div>
  );
}
