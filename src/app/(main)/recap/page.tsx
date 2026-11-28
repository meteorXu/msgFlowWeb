"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { beijingStamp } from "@/components/report-kit";
import { DailyRecapReportView } from "@/components/daily-recap-report";
import type { DailyRecapReport } from "@/lib/daily-recap-types";

/** 接口在"当天还没生成"时会回退到上一个交易日的复盘。 */
type RecapResponse = DailyRecapReport & { isPreviousTradingDay?: boolean };

export default function RecapPage() {
  const [data, setData] = useState<RecapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      setNotReady(false);
      try {
        // 加超时：请求悬住时页面会永远停在「正在整理今天的复盘…」，
        // 看上去像页面坏了，实际是请求没回来。超时后给出明确提示。
        const res = await fetch("/api/recap/daily", {
          cache: "no-store",
          signal: AbortSignal.timeout(30_000),
        });
        if (res.status === 401) throw new Error("请先登录后查看");
        if (res.status === 404) {
          if (!cancelled) setNotReady(true);
          return;
        }
        if (!res.ok) throw new Error("复盘生成失败");
        const d = (await res.json()) as RecapResponse;
        if (!cancelled) setData(d);
      } catch (e) {
        if (cancelled) return;
        if (e instanceof DOMException && e.name === "TimeoutError") {
          setError("复盘加载超时，请刷新页面重试");
          return;
        }
        setError(e instanceof Error ? e.message : "复盘生成失败");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="mx-auto w-full max-w-5xl px-1 py-2 sm:px-2 sm:py-4">
      <div className="mb-5 text-center">
        <h1 className="text-xl font-bold text-ink">盘后复盘</h1>
        <p className="mt-1 text-sm text-ink-mute">
          公开行情事实 + 各群 KOL 讨论，整理成一份每日复盘
        </p>
        {data?.isPreviousTradingDay && (
          <p className="mx-auto mt-3 inline-block rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute">
            上一交易日 · {data.date} 收盘
            {data.weekday ? ` ${data.weekday}` : ""} · 群内观点每 3 小时更新
          </p>
        )}
        {data?.asOf ? (
          <p className="mx-auto mt-2 inline-block rounded-full border border-ink/10 bg-paper-tint px-3 py-1 font-mono text-[11px] text-ink-mute">
            更新于 {beijingStamp(data.asOf)}
          </p>
        ) : null}
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-ink-mute">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">正在整理今天的复盘…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">
          {error}
        </div>
      )}

      {!loading && !error && notReady && (
        <div className="rounded-xl border border-ink/10 bg-paper p-8 text-center text-sm text-ink-mute">
          今日盘后复盘尚未生成（收盘 15:00 后开放）。
          <p className="mt-2 text-xs text-ink-pale">每天 15:30 由定时任务自动生成。</p>
        </div>
      )}

      {!loading && !error && data && (
        <ShareableCardView
          renderCard={({ cardId }) => <DailyRecapReportView data={data} cardId={cardId} />}
          shareFilename={`${data.date}-盘后复盘.png`}
        />
      )}
    </div>
  );
}
