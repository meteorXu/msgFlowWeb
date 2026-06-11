"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Clock, MousePointerClick, Route, Sparkles } from "lucide-react";

interface ClientTrace {
  days: number;
  user: {
    id: string;
    email: string;
    name: string | null;
    points: number;
    isVip: boolean;
    createdAt: string;
  };
  summary: {
    totalEvents: number;
    totalDwellMs: number;
    pageViews: number;
    actions: number;
    activeDays: number;
  };
  topPaths: {
    path: string;
    views: number;
    actions: number;
    totalDurMs: number;
    avgDurMs: number;
    lastSeenAt: string;
  }[];
  eventTypes: { eventType: string; count: number }[];
  deviceSessions: {
    deviceType: string;
    os: string;
    browser: string;
    totalEvents: number;
    views: number;
    actions: number;
    totalDurMs: number;
    firstSeenAt: string;
    lastSeenAt: string;
  }[];
  events: {
    id: string;
    eventType: string;
    path: string;
    durationMs: number | null;
    meta: Record<string, unknown> | null;
    createdAt: string;
  }[];
}

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return `${Math.max(0, Math.floor(diff / 1000))}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function userLabel(user: ClientTrace["user"]): string {
  return user.name ? `@${user.name}` : `用户 ${user.id.slice(-6)}`;
}

function labelDevice(deviceType: string): string {
  const labels: Record<string, string> = {
    pc: "PC",
    ios: "iOS",
    android: "Android",
    tablet: "Tablet",
    mobile: "Mobile",
    unknown: "Unknown",
  };
  return labels[deviceType] ?? deviceType;
}

export default function AdminClientTracePage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const userId = params.userId as string;
  const days = Number(searchParams.get("days") ?? 1);
  const [data, setData] = useState<ClientTrace | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/admin/analytics/users/${userId}?days=${days}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((trace) => {
        if (!cancelled) setData(trace);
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
  }, [userId, days]);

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
        <p className="font-display italic text-3xl text-ink-mute mb-2">No Trace</p>
        <p className="font-serif-cn text-sm text-ink-mute">没有找到该用户的轨迹数据</p>
      </div>
    );
  }

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-1 h-9 px-2 -ml-2 font-mono text-[10px] uppercase tracking-widest text-ink-mute hover:text-ink mb-3"
        >
          <ArrowLeft className="w-3 h-3" />
          Back
        </button>
        <div className="flex items-center gap-2 flex-wrap">
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            用户轨迹
          </h1>
          {data.user.isVip && (
            <span className="font-mono text-[10px] uppercase tracking-widest text-emerald-700 border border-emerald-600/50 bg-emerald-50 px-1.5 py-0.5 inline-flex items-center gap-1">
              <Sparkles className="w-2.5 h-2.5" />
              智库权限
            </span>
          )}
        </div>
        <p className="font-serif-cn text-sm text-ink-mute mt-2 break-all">
          {userLabel(data.user)} · 最近 {data.days} 天
        </p>
      </header>

      <section className="mb-10 grid grid-cols-2 lg:grid-cols-4 border-y border-ink divide-y lg:divide-y-0 lg:divide-x divide-ink">
        <Metric label="Events" value={data.summary.totalEvents.toLocaleString()} icon={<Route className="w-3 h-3" />} />
        <Metric label="进入次数" value={data.summary.pageViews.toLocaleString()} icon={<Route className="w-3 h-3" />} />
        <Metric label="点击" value={data.summary.actions.toLocaleString()} icon={<MousePointerClick className="w-3 h-3" />} />
        <Metric label="总停留" value={formatMs(data.summary.totalDwellMs)} icon={<Clock className="w-3 h-3" />} />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        <section>
          <h2 className="font-serif-cn text-2xl font-bold mb-4">兴趣路径</h2>
          <div className="border-t border-ink">
            {data.topPaths.length === 0 ? (
              <p className="py-8 border-b border-ink/15 text-sm text-ink-mute">暂无路径数据</p>
            ) : (
              data.topPaths.map((path, idx) => (
                <div key={path.path} className="grid grid-cols-[32px_1fr] gap-3 py-3 border-b border-ink/15 sm:grid-cols-12">
                  <span className="font-display italic text-xl sm:col-span-1">{String(idx + 1).padStart(2, "0")}</span>
                  <div className="min-w-0 sm:col-span-5">
                    <p className="truncate font-mono text-sm">{path.path}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-ink-mute">last {formatTimeAgo(path.lastSeenAt)}</p>
                  </div>
                  <span className="col-start-2 text-right font-mono text-xs text-ink-mute tabular-nums sm:col-span-2 sm:col-start-auto">
                    进入 {path.views.toLocaleString()}
                  </span>
                  <span className="col-start-2 text-right font-mono text-xs text-ft-red tabular-nums sm:col-span-1 sm:col-start-auto">
                    点击 {path.actions.toLocaleString()}
                  </span>
                  <span className="col-start-2 text-right font-mono text-xs text-ink tabular-nums sm:col-span-2 sm:col-start-auto">
                    总 {formatMs(path.totalDurMs)}
                  </span>
                  <span className="col-start-2 text-right font-mono text-xs text-ink-mute tabular-nums sm:col-span-1 sm:col-start-auto">
                    均 {formatMs(path.avgDurMs)}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>

        <section>
          <h2 className="font-serif-cn text-2xl font-bold mb-4">事件结构</h2>
          <div className="border-t border-ink">
            {data.eventTypes.map((event) => (
              <div key={event.eventType} className="flex items-center justify-between py-3 border-b border-ink/15">
                <span className="font-mono text-xs uppercase tracking-widest text-ink-soft">{event.eventType}</span>
                <span className="font-mono text-lg font-bold tabular-nums">{event.count.toLocaleString()}</span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="mt-12">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold mb-4">设备切换记录</h2>
        <div className="border-t border-ink">
          {data.deviceSessions.length === 0 ? (
            <p className="py-8 border-b border-ink/15 text-sm text-ink-mute">暂无设备数据</p>
          ) : (
            data.deviceSessions.map((device) => (
              <div
                key={`${device.deviceType}:${device.os}:${device.browser}`}
                className="grid grid-cols-12 items-center gap-3 border-b border-ink/15 py-3 transition-colors hover:bg-paper-tint"
              >
                <div className="col-span-12 min-w-0 sm:col-span-4">
                  <p className="font-serif-cn text-base font-bold text-ink">{labelDevice(device.deviceType)}</p>
                  <p className="mt-0.5 truncate font-mono text-[11px] text-ink-mute">
                    {device.os} · {device.browser}
                  </p>
                </div>
                <div className="col-span-6 sm:col-span-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">首次 / 最近</p>
                  <p className="font-mono text-xs text-ink-mute">
                    {formatDateTime(device.firstSeenAt)} / {formatTimeAgo(device.lastSeenAt)}
                  </p>
                </div>
                <div className="col-span-2 text-right sm:col-span-1">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">进入</p>
                  <p className="font-mono text-sm font-bold tabular-nums">{device.views.toLocaleString()}</p>
                </div>
                <div className="col-span-2 text-right sm:col-span-1">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">点击</p>
                  <p className="font-mono text-sm font-bold tabular-nums text-ft-red">{device.actions.toLocaleString()}</p>
                </div>
                <div className="col-span-2 text-right sm:col-span-2">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">停留</p>
                  <p className="font-mono text-sm font-bold tabular-nums">{formatMs(device.totalDurMs)}</p>
                </div>
                <div className="hidden text-right sm:col-span-1 sm:block">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">事件</p>
                  <p className="font-mono text-sm font-bold tabular-nums">{device.totalEvents.toLocaleString()}</p>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold mb-4">时间线 · Timeline</h2>
        <div className="border-t border-ink">
          {data.events.length === 0 ? (
            <div className="border-b border-ink/15 py-12 text-center text-sm text-ink-mute">最近没有行为记录</div>
          ) : (
            data.events.map((event) => (
              <div
                key={event.id}
                className="grid grid-cols-[86px_1fr] gap-x-3 gap-y-1 py-2.5 border-b border-ink/10 text-sm items-start hover:bg-paper-tint transition-colors sm:grid-cols-12"
              >
                <span className="font-mono text-xs text-ink-mute tabular-nums sm:col-span-3">
                  {formatDateTime(event.createdAt)}
                </span>
                <span
                  className={`font-mono text-[10px] uppercase tracking-widest sm:col-span-2 ${
                    event.eventType === "action" ? "text-ft-red" : "text-ink-soft"
                  }`}
                >
                  {event.eventType}
                </span>
                <span className="col-span-2 font-mono text-xs text-ink break-all sm:col-span-4">{event.path}</span>
                <span className="col-start-2 text-left font-mono text-xs text-ink-mute sm:col-span-1 sm:col-start-auto sm:text-right">
                  {event.durationMs ? formatMs(event.durationMs) : ""}
                </span>
                <span className="col-span-2 font-mono text-[10px] text-ink-pale break-all sm:col-span-2">
                  {event.meta ? JSON.stringify(event.meta).slice(0, 80) : ""}
                </span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  icon,
}: {
  label: string;
  value: string;
  icon: ReactNode;
}) {
  return (
    <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
        {icon}
        {label}
      </p>
      <p className="font-display text-4xl md:text-5xl font-black leading-none">{value}</p>
    </div>
  );
}
