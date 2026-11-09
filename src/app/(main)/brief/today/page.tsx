import { auth } from "@/lib/auth";
import { getPlanMessages } from "@/lib/plan-messages";
import { PlanFeed } from "./plan-feed";

export const dynamic = "force-dynamic";

function formatWindowLabel(startIso: string, endIso: string): string {
  const bj = (iso: string) => {
    const d = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
    return `${d.slice(5, 10).replace("-", "/")} ${d.slice(11, 16)}`;
  };
  return `${bj(startIso)} → ${bj(endIso)}`;
}

export default async function BriefTodayPage() {
  const session = await auth();
  const result = await getPlanMessages();

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <section className="rounded-2xl border border-ink/10 bg-paper p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-ink">盘前计划</h1>
            <p className="mt-1.5 text-sm leading-6 text-ink-mute">
              收盘后到次日开盘前，各频道发出来的次日计划与复盘。
              <br />
              原文呈现，不改写、不摘要 —— 命中的标记词会标出来。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <span className="rounded-lg border border-ink/10 bg-paper-tint px-2.5 py-1.5 font-mono text-[11px] text-ink-mute">
              窗口 {formatWindowLabel(result.windowStart, result.windowEnd)}
            </span>
            <span className="rounded-lg bg-indigo-50 px-2.5 py-1.5 font-mono text-[11px] font-medium text-indigo-700">
              盘前计划 {result.planCount}
            </span>
            <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] font-medium text-slate-600">
              复盘 {result.reviewCount}
            </span>
          </div>
        </div>
        {session?.user?.id ? null : (
          <p className="mt-3 rounded-lg border border-amber-200/60 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            登录后可以按频道订阅提醒。
          </p>
        )}
      </section>

      <PlanFeed
        groups={result.groups}
        windowStart={result.windowStart}
        windowEnd={result.windowEnd}
        planCount={result.planCount}
        reviewCount={result.reviewCount}
        total={result.total}
      />
    </div>
  );
}
