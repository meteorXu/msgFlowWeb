"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { IntradayChannel, IntradaySignal } from "@/lib/intraday-signals";

type SideFilter = "all" | "buy" | "sell";

interface IntradayFeedProps {
  channels: IntradayChannel[];
  isToday: boolean;
  totalSignals: number;
  buyCount: number;
  sellCount: number;
}

export function IntradayFeed({
  channels,
  isToday,
  totalSignals,
  buyCount,
  sellCount,
}: IntradayFeedProps) {
  const [keyword, setKeyword] = useState("");
  const [side, setSide] = useState<SideFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return channels
      .map((channel) => {
        const keep = (signal: IntradaySignal) => {
          if (side !== "all" && signal.action !== side) return false;
          if (!needle) return true;
          return (
            channel.name.toLowerCase().includes(needle) ||
            signal.content.toLowerCase().includes(needle)
          );
        };
        return {
          ...channel,
          buys: channel.buys.filter(keep),
          sells: channel.sells.filter(keep),
        };
      })
      .filter((channel) => channel.buys.length + channel.sells.length > 0);
  }, [channels, keyword, side]);

  const toggle = (channelId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  const refresh = () => {
    setRefreshing(true);
    window.location.reload();
  };

  const renderSignal = (signal: IntradaySignal) => {
    const isBuy = signal.action === "buy";
    return (
      <li
        key={signal.id}
        className="group flex gap-3 border-l-2 border-transparent px-4 py-2.5 transition hover:bg-slate-50/60"
      >
        <span
          className={cn(
            "mt-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded",
            isBuy ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600",
          )}
        >
          {isBuy ? (
            <ArrowUpRight className="h-3.5 w-3.5" />
          ) : (
            <ArrowDownRight className="h-3.5 w-3.5" />
          )}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-ink-pale">
          {signal.timeLabel}
        </span>
        <span className="min-w-0 flex-1">
          <span className="whitespace-pre-wrap break-words font-serif-cn text-[14px] leading-6 text-slate-700">
            {signal.content}
          </span>
          {signal.matched.length > 0 && (
            <span className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-ink-pale">
              {signal.matched.slice(0, 5).map((word) => (
                <span
                  key={word}
                  className={cn(
                    "rounded px-1 py-0.5",
                    isBuy ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600",
                  )}
                >
                  {word}
                </span>
              ))}
            </span>
          )}
        </span>
        <Link
          href={`/zhibojian?channel=${signal.channelId}`}
          className="flex-shrink-0 self-start text-[11px] text-ink-pale opacity-0 transition hover:text-sky-700 focus:opacity-100 group-hover:opacity-100"
        >
          原消息
        </Link>
      </li>
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-ink/10 bg-paper p-3 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-pale" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜频道名或内容…"
              className="w-full rounded-lg border border-ink/10 bg-white py-2 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-ink/10 bg-white p-0.5">
              {(
                [
                  ["all", `全部 ${totalSignals}`],
                  ["buy", `买入 ${buyCount}`],
                  ["sell", `卖出 ${sellCount}`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSide(value)}
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-xs font-medium transition",
                    side === value
                      ? "bg-ink text-paper"
                      : "text-ink-mute hover:bg-paper-tint hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-white px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              刷新
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-ink/10 bg-paper p-10 text-center text-sm text-ink-mute">
          这个时段里没有匹配的交易信号。
          <p className="mt-2 text-xs text-ink-pale">
            {isToday ? "开盘后各频道一动手，这里就会出现。" : "上一场没有识别到买卖动作。"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((channel) => {
            const isCollapsed = collapsed.has(channel.channelId);
            const count = channel.buys.length + channel.sells.length;
            return (
              <section
                key={channel.channelId}
                className="overflow-hidden rounded-xl border border-ink/10 bg-paper shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => toggle(channel.channelId)}
                  className="flex w-full items-center gap-3 border-b border-ink/10 bg-paper-tint px-4 py-3 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sm">
                    {channel.icon || "#"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">
                      {channel.name}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-mute">
                      {channel.buys.length > 0 && (
                        <span className="rounded bg-red-50 px-1.5 py-0.5 font-medium text-red-700">
                          买入 {channel.buys.length}
                        </span>
                      )}
                      {channel.sells.length > 0 && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                          卖出 {channel.sells.length}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className="flex-shrink-0 font-mono text-[11px] text-ink-pale">
                    {count} 条
                  </span>
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                  ) : (
                    <ChevronDown className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                  )}
                </button>

                {!isCollapsed && (
                  <div className="divide-y divide-ink/5">
                    {channel.buys.length > 0 && (
                      <div>
                        <p className="px-4 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-red-600">
                          买入 / 加仓
                        </p>
                        <ul>{channel.buys.map(renderSignal)}</ul>
                      </div>
                    )}
                    {channel.sells.length > 0 && (
                      <div>
                        <p className="px-4 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600">
                          卖出 / 减仓
                        </p>
                        <ul>{channel.sells.map(renderSignal)}</ul>
                      </div>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
