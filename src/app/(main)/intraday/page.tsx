import { getIntradaySignals } from "@/lib/intraday-signals";
import { IntradayFeed } from "./intraday-feed";

export const dynamic = "force-dynamic";

function formatWindowLabel(startIso: string, endIso: string): string {
  const bj = (iso: string) => {
    const d = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
    return `${d.slice(5, 10).replace("-", "/")} ${d.slice(11, 16)}`;
  };
  return `${bj(startIso)} → ${bj(endIso)}`;
}

export default async function IntradayPage() {
  const result = await getIntradaySignals();

  return (
    <div className="mx-auto w-full max-w-5xl space-y-5 px-1 py-2 sm:px-2 sm:py-4">
      <header className="text-center">
        <h1 className="text-xl font-bold text-ink">盘中交易</h1>
        <p className="mt-1 text-sm text-ink-mute">
          各频道当天实际发生的买卖 —— 和「盘后复盘」对标，一个看谁动了手，一个看收盘后怎么复盘
        </p>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <span className="rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute">
            {result.isToday ? "当日时段" : "上一场"} · {formatWindowLabel(result.windowStart, result.windowEnd)}
          </span>
          <span className="rounded-full bg-red-50 px-3 py-1 font-mono text-[11px] font-medium text-red-700">
            买入 {result.buyCount}
          </span>
          <span className="rounded-full bg-emerald-50 px-3 py-1 font-mono text-[11px] font-medium text-emerald-700">
            卖出 {result.sellCount}
          </span>
        </div>
      </header>

      <IntradayFeed
        channels={result.channels}
        isToday={result.isToday}
        totalSignals={result.totalSignals}
        buyCount={result.buyCount}
        sellCount={result.sellCount}
      />
    </div>
  );
}
