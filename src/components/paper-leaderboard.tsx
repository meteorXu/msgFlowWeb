"use client";

import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";

import { cn } from "@/lib/utils";
import type { PaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";
import {
  DEFAULT_PAPER_LEADERBOARD_SORT,
  nextPaperLeaderboardSort,
  sortPaperLeaderboardRows,
  type PaperLeaderboardSort,
  type PaperLeaderboardSortKey,
} from "@/lib/paper-leaderboard-sort";

function tone(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "text-ink-mute";
  if (value > 0) return "text-red-600";
  if (value < 0) return "text-emerald-600";
  return "text-ink-mute";
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

const SORT_COLUMNS: Array<{ key: PaperLeaderboardSortKey; label: string }> = [
  { key: "dayPnl", label: "当日盈亏" },
  { key: "monthPnl", label: "当月盈亏" },
  { key: "cumPnl", label: "累计盈亏" },
];

function SortHeader({
  column,
  sort,
  onSort,
}: {
  column: (typeof SORT_COLUMNS)[number];
  sort: PaperLeaderboardSort;
  onSort: (key: PaperLeaderboardSortKey) => void;
}) {
  const active = sort.key === column.key;
  const direction = active ? sort.direction : null;
  const ariaSort = direction === "desc" ? "descending" : direction === "asc" ? "ascending" : "none";
  const nextDirection = direction === "desc" ? "升序" : "降序";

  return (
    <th scope="col" aria-sort={ariaSort} className="px-2 py-2 text-right font-normal">
      <button
        type="button"
        onClick={() => onSort(column.key)}
        className={cn(
          "inline-flex items-center gap-1 font-normal transition-colors hover:text-ink",
          active && "text-ink",
        )}
        aria-label={`${column.label}${active ? `，当前${direction === "desc" ? "降序" : "升序"}，点击切换为${nextDirection}` : "，点击排序"}`}
      >
        {column.label}
        {direction ? (
          direction === "desc" ? (
            <ArrowDown className="h-3.5 w-3.5" aria-hidden />
          ) : (
            <ArrowUp className="h-3.5 w-3.5" aria-hidden />
          )
        ) : null}
      </button>
    </th>
  );
}

/**
 * The cumulative simulation leaderboard: every channel that has ever traded,
 * with the reader choosing which profit column orders them.
 */
export function PaperLeaderboard({ board }: { board: PaperDailyLeaderboard }) {
  const [sort, setSort] = useState<PaperLeaderboardSort>(DEFAULT_PAPER_LEADERBOARD_SORT);

  const rows = useMemo(
    () => sortPaperLeaderboardRows(board.rows, sort.key, sort.direction),
    [board.rows, sort],
  );

  if (board.rows.length === 0) {
    return <p className="py-4 text-center text-xs text-ink-mute">暂无在模拟盘成交过的频道</p>;
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
              <th scope="col" className="px-4 py-2 font-normal">#</th>
              <th scope="col" className="px-2 py-2 font-normal">频道</th>
              {SORT_COLUMNS.map((column) => (
                <SortHeader
                  key={column.key}
                  column={column}
                  sort={sort}
                  onSort={(key) => setSort((current) => nextPaperLeaderboardSort(current, key))}
                />
              ))}
              <th scope="col" className="px-4 py-2 text-right font-normal">持仓</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={row.channelId} className="border-b border-ink/5 last:border-0">
                <td className="px-4 py-2 font-mono text-xs text-ink-mute">
                  {String(index + 1).padStart(2, "0")}
                </td>
                <td className="px-2 py-2">
                  <span className="inline-flex items-baseline gap-1.5">
                    <Link
                      href={`/content/${encodeURIComponent(row.channelId)}?tab=performance`}
                      className="font-medium text-ink underline-offset-4 transition-colors hover:text-teal-800 hover:underline"
                    >
                      {row.name}
                    </Link>
                    {row.listedFor === "holding" ? (
                      <span
                        className="rounded bg-ink/[0.06] px-1 text-[10px] font-medium leading-4 text-ink-mute"
                        title={row.carriedForward ? "使用最近净值，当日盈亏记 0" : "今日无成交，按持仓浮动盈亏计入"}
                      >
                        持仓
                      </span>
                    ) : null}
                    {row.listedFor === "history" ? (
                      <span
                        className="rounded bg-ink/[0.06] px-1 text-[10px] font-medium leading-4 text-ink-mute"
                        title={row.carriedForward ? "使用最近净值，已清仓，按累计盈亏计入对比" : "已清仓，按历史累计盈亏计入对比"}
                      >
                        已清仓
                      </span>
                    ) : null}
                  </span>
                </td>
                <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(row.dayPnl))}>
                  {money(row.dayPnl)}
                </td>
                <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(row.monthPnl))}>
                  {money(row.monthPnl)}
                </td>
                <td className={cn("px-2 py-2 text-right font-mono text-xs", tone(row.cumPnl))}>
                  {money(row.cumPnl)}
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs text-ink-soft">
                  {row.positionCount}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-mute">
        较早日期的成交因 1 分钟行情已过保留期，按当日收盘价近似。
      </p>
    </>
  );
}
