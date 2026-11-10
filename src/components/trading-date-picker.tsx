"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * 按交易日期回看。
 *
 * 每个交易日 09:00 的归档任务会把两个交易区间的证据落库，
 * 这里选一个日期就切到那一天的快照。
 */
export function TradingDatePicker({
  today,
  archivedDates,
}: {
  today: string;
  archivedDates?: string[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const current = searchParams.get("date") ?? "";
  const [value, setValue] = useState(current);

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
      <input
        type="date"
        value={value}
        max={today}
        onChange={(event) => {
          setValue(event.target.value);
          go(event.target.value);
        }}
        className="rounded-md border border-ink/15 bg-white px-2 py-1 font-mono text-[11px] text-ink outline-none focus:border-teal-900"
      />
      {current ? (
        <button
          type="button"
          onClick={() => {
            setValue("");
            go("");
          }}
          className="rounded-md border border-ink/15 bg-white px-2 py-1 text-[11px] text-ink-mute transition hover:border-ink/30 hover:text-ink"
        >
          回到今天
        </button>
      ) : null}
      {archivedDates && archivedDates.length > 0 ? (
        <span className="flex flex-wrap items-center gap-1">
          {archivedDates.slice(0, 6).map((date) => (
            <button
              key={date}
              type="button"
              onClick={() => {
                setValue(date);
                go(date);
              }}
              className={cn(
                "rounded-md border border-ink/15 bg-white px-1.5 py-0.5 font-mono text-[11px] transition hover:border-ink/30",
                current === date ? "border-teal-900 text-ink" : "text-ink-mute",
              )}
            >
              {date.slice(5)}
            </button>
          ))}
        </span>
      ) : null}
    </div>
  );
}
