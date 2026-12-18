"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { DailyRecapReportView } from "@/components/daily-recap-report";
import { TradingDatePicker } from "@/components/trading-date-picker";
import { BackToTop } from "@/components/back-to-top";
import type { DailyRecapReport } from "@/lib/daily-recap-types";
import type { PaperDailyLeaderboard } from "@/lib/paper-daily-leaderboard";

/** 接口在"当天还没生成"时会回退到上一个交易日的复盘。 */
type RecapResponse = DailyRecapReport & { isPreviousTradingDay?: boolean };

export function RecapClient({
  initialDate,
  dates,
}: {
  /** The day the reader asked for; null means the latest. */
  initialDate: string | null;
  /** The days that have a report. */
  dates: string[];
}) {
  const [data, setData] = useState<RecapResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  /** The leaderboard of the simulation for the day of the report. */
  const [leaderboard, setLeaderboard] = useState<PaperDailyLeaderboard | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      setNotReady(false);
      try {
        // 加超时：请求悬住时页面会永远停在「正在整理今天的复盘…」，
        // 看上去像页面坏了，实际是请求没回来。超时后给出明确提示。
        const query = initialDate ? `?date=${encodeURIComponent(initialDate)}` : "";
        const res = await fetch(`/api/recap/daily${query}`, {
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
        // The leaderboard belongs to the day of the report - when the report
        // falls back to the previous trading day, the board falls back with it.
        try {
          const boardRes = await fetch(
            `/api/paper/leaderboard?date=${encodeURIComponent(d.date)}`,
            { cache: "no-store", signal: AbortSignal.timeout(20_000) },
          );
          if (boardRes.ok) {
            const board = (await boardRes.json()) as PaperDailyLeaderboard;
            if (!cancelled) setLeaderboard(board);
          }
        } catch {
          // The board is an extra: the recap is still worth showing without it.
        }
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
  }, [initialDate]);

  return (
    <div className="mx-auto w-full max-w-5xl px-1 py-2 sm:px-2 sm:py-4">
      <div className="mb-5 text-center">
        <h1 className="text-xl font-bold text-ink">盘后复盘</h1>
        {data?.isPreviousTradingDay && (
          <p className="mx-auto mt-3 inline-block rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute">
            上一交易日 · {data.date} 收盘
            {data.weekday ? ` ${data.weekday}` : ""}
          </p>
        )}
        {data && !data.isPreviousTradingDay && initialDate && (
          <p className="mx-auto mt-3 inline-block rounded-full border border-ink/15 bg-paper px-3 py-1 font-mono text-[11px] text-ink-mute">
            回看 · {data.date} 收盘
            {data.weekday ? ` ${data.weekday}` : ""}
          </p>
        )}
      </div>

      <div className="mb-5 flex justify-center">
        <TradingDatePicker archivedDates={dates} />
      </div>

      {loading && (
        <div className="flex flex-col items-center justify-center py-20 text-ink-mute">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">正在整理今天的复盘…</p>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-lg border border-rose-100 bg-rose-50 p-5 text-center text-sm text-rose-600">
          {error}
        </div>
      )}

      {!loading && !error && notReady && (
        <div className="rounded-lg border border-ink/10 bg-paper p-8 text-center text-sm text-ink-mute">
          {initialDate ? "这一天没有复盘。" : "今日复盘尚未生成，收盘后更新。"}
        </div>
      )}

      {!loading && !error && data && (
        <ShareableCardView
          renderCard={({ cardId }) => (
            <DailyRecapReportView data={data} cardId={cardId} leaderboard={leaderboard} />
          )}
          shareFilename={`${data.date}-盘后复盘.png`}
        />
      )}
      {/* 与其它主页面一致的「回到顶部」浮标 */}
      <BackToTop />
    </div>
  );
}
