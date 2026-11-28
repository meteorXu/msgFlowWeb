"use client";

import { useState } from "react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { beijingStamp } from "@/components/report-kit";
import { DailyRecapReportView } from "@/components/daily-recap-report";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/**
 * 复盘页的客户端部分：只负责交互（分享/导出、刷新）。
 *
 * 数据由服务端渲染时就已经带进来了 —— 页面不再等一次客户端请求。
 */
export function RecapView({
  report: initialReport,
  isPreviousTradingDay: initialIsPreviousTradingDay,
}: {
  report: DailyRecapReport;
  isPreviousTradingDay: boolean;
}) {
  const [report, setReport] = useState(initialReport);
  const [isPreviousTradingDay, setIsPreviousTradingDay] = useState(initialIsPreviousTradingDay);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      const res = await fetch("/api/recap/daily", { cache: "no-store" });
      if (!res.ok) throw new Error("刷新失败");
      const data = (await res.json()) as DailyRecapReport & { isPreviousTradingDay?: boolean };
      setReport(data);
      setIsPreviousTradingDay(Boolean(data.isPreviousTradingDay));
    } catch {
      setError("刷新失败，请稍后重试");
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-1 py-2 sm:px-2 sm:py-4">
      <div className="mb-5 text-center">
        <h1 className="text-xl font-bold text-ink">盘后复盘</h1>
        <p className="mt-1 text-sm text-ink-mute">
          公开行情事实 + 各群 KOL 讨论，整理成一份每日复盘
        </p>
        {isPreviousTradingDay && (
          <p className="mx-auto mt-3 inline-block rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute">
            上一交易日 · {report.date} 收盘
            {report.weekday ? ` ${report.weekday}` : ""} · 群内观点每 3 小时更新
          </p>
        )}
        {report.asOf ? (
          <p className="mx-auto mt-2 inline-block rounded-full border border-ink/10 bg-paper-tint px-3 py-1 font-mono text-[11px] text-ink-mute">
            更新于 {beijingStamp(report.asOf)}
          </p>
        ) : null}
        <div className="mt-3 flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute disabled:opacity-50"
          >
            {refreshing ? "刷新中…" : "刷新"}
          </button>
          {error ? <span className="font-mono text-[11px] text-ft-red">{error}</span> : null}
        </div>
      </div>

      <ShareableCardView
        renderCard={({ cardId }) => <DailyRecapReportView data={report} cardId={cardId} />}
        shareFilename={`${report.date}-盘后复盘.png`}
      />
    </div>
  );
}
