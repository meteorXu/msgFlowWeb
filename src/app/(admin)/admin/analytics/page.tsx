"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, Users, Clock, MousePointerClick } from "lucide-react";

interface Analytics {
  days: number;
  summary: {
    totalEvents: number;
    uniqueUsers: number;
    peakDailyUsers: number;
    pageViews: number;
    actions: number;
    totalDwellMs: number;
  };
  topPaths: { path: string; views: number; totalDurMs: number; avgDurMs: number }[];
  daily: {
    day: string;
    uniqueUsers: number;
    totalEvents: number;
    pageViews: number;
    actions: number;
    avgDurMs: number;
  }[];
  actions: { path: string; count: number }[];
  dwell: { userId: string; email: string; totalDurMs: number; viewCount: number }[];
  recent: {
    id: string;
    eventType: string;
    path: string;
    durationMs: number | null;
    meta: Record<string, unknown> | null;
    email: string;
    createdAt: string;
  }[];
}

const TIME_RANGES = [
  { label: "1d", days: 1 },
  { label: "7d", days: 7 },
  { label: "30d", days: 30 },
];

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

function formatTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(7);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/analytics?days=${days}`)
      .then((res) => {
        if (res.ok) return res.json();
        if (res.status === 403) {
          setData(null);
          return null;
        }
        throw new Error("fetch failed");
      })
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch(() => {
        if (!cancelled) setData(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [days]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-ink" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="border border-ink py-16 text-center">
        <p className="font-display italic text-3xl text-ink-mute mb-2">No Access</p>
        <p className="font-serif-cn text-sm text-ink-mute">需要 admin 权限</p>
      </div>
    );
  }

  return (
    <div className="w-full bg-paper text-ink">
      {/* Header */}
      <header className="border-b-2 border-ink pb-4 mb-6 flex items-end justify-between gap-4">
        <div>
          <div className="flex items-baseline gap-2 mb-2">
            <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
            <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
              行为分析
            </h1>
          </div>
          <p className="font-serif-cn text-sm text-ink-mute mt-2">贵宾客户在站内的访问路径、停留时长与点击</p>
        </div>
        <div className="flex gap-1">
          {TIME_RANGES.map((r) => (
            <button
              key={r.days}
              onClick={() => {
                setDays(r.days);
                setLoading(true);
              }}
              className={`h-8 px-3 font-mono text-xs uppercase tracking-widest border ${
                days === r.days
                  ? "bg-ink text-paper border-ink"
                  : "bg-paper text-ink border-ink/20 hover:border-ink"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      {/* Dateline stats */}
      <section className="mb-10 grid grid-cols-2 lg:grid-cols-4 border-y border-ink divide-y lg:divide-y-0 lg:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <Activity className="w-3 h-3" /> Events
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {data.summary.totalEvents.toLocaleString()}
          </p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <Users className="w-3 h-3" /> VIP Clients
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {data.summary.uniqueUsers.toLocaleString()}
          </p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <Clock className="w-3 h-3" /> Total Dwell
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {formatMs(data.summary.totalDwellMs)}
          </p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <MousePointerClick className="w-3 h-3" /> Actions
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {data.summary.actions.toLocaleString()}
          </p>
        </div>
      </section>

      {/* Top paths */}
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          热门路径 · Top Paths
        </h2>
        <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
          by page views
        </p>
      </div>

      {data.topPaths.length === 0 ? (
        <div className="border border-ink py-12 text-center">
          <p className="font-display italic text-2xl text-ink-mute">No Data Yet</p>
          <p className="font-serif-cn text-xs text-ink-mute mt-2">贵宾客户开始访问后会出现在这里</p>
        </div>
      ) : (
        <div className="border-t border-ink">
          {data.topPaths.map((p, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <div
                key={p.path}
                className="grid grid-cols-12 gap-4 py-3 border-b border-ink/15 hover:bg-paper-tint transition-colors items-center"
              >
                <span className="col-span-1 font-display italic text-2xl text-ink leading-none">{num}</span>
                <div className="col-span-6 min-w-0">
                  <p className="font-mono text-sm text-ink truncate">{p.path}</p>
                </div>
                <div className="col-span-2 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Views</p>
                  <p className="font-mono text-base font-bold text-ink tabular-nums">{p.views.toLocaleString()}</p>
                </div>
                <div className="col-span-3 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Avg Dwell</p>
                  <p className="font-mono text-base font-bold text-ink tabular-nums">{formatMs(p.avgDurMs)}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Top users by dwell */}
      <div className="flex items-baseline justify-between mt-12 mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          深度贵宾 · Top by Dwell
        </h2>
        <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
          who spent the most time
        </p>
      </div>

      {data.dwell.length === 0 ? (
        <div className="border border-ink py-12 text-center">
          <p className="font-display italic text-2xl text-ink-mute">No Dwell Data</p>
        </div>
      ) : (
        <div className="border-t border-ink">
          {data.dwell.map((u, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <Link
                key={u.userId}
                href={`/admin/analytics/users/${u.userId}?days=${days}`}
                className="grid grid-cols-12 gap-4 py-3 border-b border-ink/15 hover:bg-paper-tint transition-colors items-center"
              >
                <span className="col-span-1 font-display italic text-2xl text-ink leading-none">{num}</span>
                <div className="col-span-7 min-w-0">
                  <p className="font-serif-cn text-base text-ink truncate">{u.email}</p>
                </div>
                <div className="col-span-2 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Dwell</p>
                  <p className="font-mono text-base font-bold text-ink tabular-nums">{formatMs(u.totalDurMs)}</p>
                </div>
                <div className="col-span-2 text-right">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Views</p>
                  <p className="font-mono text-base font-bold text-ink-soft tabular-nums">{u.viewCount.toLocaleString()}</p>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      {/* Recent activity */}
      <div className="flex items-baseline justify-between mt-12 mb-4">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          实时动态 · Live Feed
        </h2>
        <p className="font-mono text-[11px] text-ink-mute uppercase tracking-wider">
          last 50 events
        </p>
      </div>

      <div className="border-t border-ink">
        {data.recent.length === 0 ? (
          <div className="border-b border-ink/15 py-12 text-center">
            <p className="font-display italic text-2xl text-ink-mute">Quiet</p>
          </div>
        ) : (
          data.recent.map((e) => (
            <div
              key={e.id}
              className="grid grid-cols-12 gap-4 py-2.5 border-b border-ink/10 text-sm items-center hover:bg-paper-tint transition-colors"
            >
              <span className="col-span-3 font-mono text-xs text-ink-mute tabular-nums">
                {formatTimeAgo(e.createdAt)}
              </span>
              <span className="col-span-3 font-mono text-xs text-ink truncate">
                {e.email}
              </span>
              <span
                className={`col-span-2 font-mono text-[10px] uppercase tracking-widest ${
                  e.eventType === "page_view"
                    ? "text-ink-soft"
                    : e.eventType === "action"
                    ? "text-ft-red"
                    : "text-ink-mute"
                }`}
              >
                {e.eventType}
              </span>
              <span className="col-span-3 font-mono text-xs text-ink truncate">
                {e.path}
              </span>
              <span className="col-span-1 text-right font-mono text-xs text-ink-mute tabular-nums">
                {e.durationMs ? formatMs(e.durationMs) : ""}
              </span>
            </div>
          ))
        )}
      </div>

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Analytics
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          What the VIP client does is the signal.
        </p>
      </footer>
    </div>
  );
}
