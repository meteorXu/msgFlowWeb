import type { AuctionBenchmarkRow } from "@/lib/market-data";
import { cn } from "@/lib/utils";

/**
 * The stocks that were strong at the call auction.
 *
 * This is a fact of the opening auction rather than of a channel, so the
 * list renders the same for every reader. `data-msg-id` is not set here: the
 * rows are not messages and the evidence timeline must not jump to them.
 */
export function AuctionBenchmarkList({
  rows,
  className,
}: {
  rows: AuctionBenchmarkRow[];
  className?: string;
}) {
  if (rows.length === 0) {
    return <p className="py-4 text-center text-xs text-ink-mute">今日无竞价风向标数据</p>;
  }
  return (
    <ol className={cn("divide-y divide-ink/5", className)}>
      {rows.map((row, index) => (
        <li key={row.code} className="flex items-baseline gap-3 py-2.5 first:pt-0 last:pb-0">
          <span className="w-6 shrink-0 font-mono text-xs leading-6 text-ink-mute">
            {String(index + 1).padStart(2, "0")}
          </span>
          <span className="min-w-0 flex-1 leading-6">
            <span className="font-serif-cn text-[14px] text-ink">{row.name}</span>
            <span className="ml-1.5 font-mono text-[11px] text-ink-mute">{row.code}</span>
            {row.tags.length ? (
              <span className="ml-1.5 text-[11px] text-ink-mute">? {row.tags.join(" / ")}</span>
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 font-mono text-xs",
              row.auctionPct === null
                ? "text-ink-mute"
                : row.auctionPct > 0
                  ? "text-red-600"
                  : row.auctionPct < 0
                    ? "text-emerald-600"
                    : "text-ink-mute",
            )}
          >
            {row.auctionPct === null
              ? "--"
              : `${row.auctionPct > 0 ? "+" : ""}${row.auctionPct.toFixed(2)}%`}
          </span>
        </li>
      ))}
    </ol>
  );
}
