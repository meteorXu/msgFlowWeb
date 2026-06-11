"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { Activity, ChevronLeft, ChevronRight, Clock, MousePointerClick, Users } from "lucide-react";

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
  topPaths: {
    path: string;
    views: number;
    actions: number;
    totalDurMs: number;
    avgDurMs: number;
    lastSeenAt: string;
  }[];
  daily: {
    day: string;
    uniqueUsers: number;
    totalEvents: number;
    pageViews: number;
    actions: number;
    avgDurMs: number;
  }[];
  actions: { path: string; count: number }[];
  deviceDistribution: {
    deviceType: string;
    os: string;
    browser: string;
    uniqueUsers: number;
    totalEvents: number;
    views: number;
    actions: number;
    totalDurMs: number;
  }[];
  deviceInterestPaths: {
    deviceType: string;
    path: string;
    views: number;
    actions: number;
    totalDurMs: number;
  }[];
  zhibojianChannelStats: {
    channelId: string;
    channelName: string;
    opens: number;
    totalDurMs: number;
    lastSeenAt: string;
  }[];
  dwell: {
    userId: string;
    email: string;
    username: string | null;
    totalDurMs: number;
    viewCount: number;
    actionCount: number;
    eventCount: number;
    activeDays: number;
    firstSeenAt: string;
    lastSeenAt: string;
    lifecycleStage: "new" | "returning" | "engaged" | "deep";
    favoritePath: {
      path: string;
      totalDurMs: number;
      views: number;
      actions: number;
    } | null;
  }[];
  recent: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    items: {
      id: string;
      eventType: string;
      path: string;
      durationMs: number | null;
      meta: Record<string, unknown> | null;
      email: string;
      username: string | null;
      createdAt: string;
    }[];
  };
}

const TIME_RANGES = [
  { label: "1D", days: 1 },
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
];

function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

function formatTimeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return `${Math.max(0, Math.floor(diff / 1000))}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function userLabel(username: string | null, email: string): string {
  return username ? `@${username}` : "未命名用户";
}

function stageLabel(stage: Analytics["dwell"][number]["lifecycleStage"]): string {
  const labels = {
    new: "新用户",
    returning: "回访",
    engaged: "高意向",
    deep: "深度",
  };
  return labels[stage];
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

export default function AdminAnalyticsPage() {
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [days, setDays] = useState(1);
  const [recentPage, setRecentPage] = useState(1);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`/api/admin/analytics?days=${days}&recentPage=${recentPage}`)
      .then((res) => {
        if (res.ok) return res.json();
        if (res.status === 403 || res.status === 401) {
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
  }, [days, recentPage]);

  function changeDays(nextDays: number) {
    setDays(nextDays);
    setRecentPage(1);
  }

  if (loading && !data) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-b-2 border-ink" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="border border-ink py-16 text-center">
        <p className="mb-2 font-display text-3xl italic text-ink-mute">No Access</p>
        <p className="font-serif-cn text-sm text-ink-mute">需要 admin 权限</p>
      </div>
    );
  }

  const recentStart = data.recent.total === 0 ? 0 : (data.recent.page - 1) * data.recent.pageSize + 1;
  const recentEnd = Math.min(data.recent.page * data.recent.pageSize, data.recent.total);
  const devicePathGroups = data.deviceInterestPaths.reduce<Record<string, typeof data.deviceInterestPaths>>((acc, item) => {
    const rows = acc[item.deviceType] ?? [];
    rows.push(item);
    acc[item.deviceType] = rows;
    return acc;
  }, {});

  return (
    <div className="w-full bg-paper text-ink">
      <header className="mb-6 flex flex-col gap-4 border-b-2 border-ink pb-4 md:flex-row md:items-end md:justify-between">
        <div>
          <div className="mb-2 flex items-baseline gap-2">
            <span className="font-display text-lg font-black italic leading-none text-ft-red">§</span>
            <h1 className="font-serif-cn text-3xl font-black leading-none tracking-tight md:text-4xl">
              行为分析
            </h1>
          </div>
          <p className="font-serif-cn text-sm text-ink-mute">
            统计用户对页面的兴趣强弱、停留时长、点击行为与回访深度
          </p>
        </div>
        <div className="flex w-full gap-1 md:w-auto">
          {TIME_RANGES.map((r) => (
            <button
              key={r.days}
              onClick={() => changeDays(r.days)}
              className={`h-8 flex-1 border px-3 font-mono text-xs uppercase tracking-widest md:flex-none ${
                days === r.days
                  ? "border-ink bg-ink text-paper"
                  : "border-ink/20 bg-paper text-ink hover:border-ink"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </header>

      <section className="mb-10 grid grid-cols-2 border-y border-ink divide-y divide-ink md:grid-cols-4 md:divide-x md:divide-y-0">
        <Metric label="Events" value={data.summary.totalEvents.toLocaleString()} icon={<Activity className="h-3 w-3" />} />
        <Metric label="用户数" value={data.summary.uniqueUsers.toLocaleString()} icon={<Users className="h-3 w-3" />} />
        <Metric label="总停留" value={formatMs(data.summary.totalDwellMs)} icon={<Clock className="h-3 w-3" />} />
        <Metric label="Actions" value={data.summary.actions.toLocaleString()} icon={<MousePointerClick className="h-3 w-3" />} />
      </section>

      <SectionTitle title="兴趣路径" caption="按总停留、点击和进入次数排序" />
      {data.topPaths.length === 0 ? (
        <EmptyState title="No Data Yet" text="用户开始访问后会出现在这里" />
      ) : (
        <div className="border-t border-ink">
          {data.topPaths.map((p, idx) => (
            <div
              key={p.path}
              className="grid grid-cols-12 items-center gap-3 border-b border-ink/15 py-3 transition-colors hover:bg-paper-tint"
            >
              <span className="col-span-2 font-display text-2xl italic leading-none text-ink md:col-span-1">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <div className="col-span-10 min-w-0 md:col-span-4">
                <p className="truncate font-mono text-sm text-ink">{p.path}</p>
                <p className="mt-0.5 font-mono text-[10px] text-ink-mute">last {formatTimeAgo(p.lastSeenAt)}</p>
              </div>
              <div className="col-span-4 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">进入</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{p.views.toLocaleString()}</p>
              </div>
              <div className="col-span-4 text-right md:col-span-1">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">点击</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{p.actions.toLocaleString()}</p>
              </div>
              <div className="col-span-4 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">总停留</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{formatMs(p.totalDurMs)}</p>
              </div>
              <div className="col-span-12 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">平均停留</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{formatMs(p.avgDurMs)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <SectionTitle title="直播间频道兴趣" caption="/zhibojian 内频道打开与停留" className="mt-12" />
      {data.zhibojianChannelStats.length === 0 ? (
        <EmptyState title="No Channel Data" text="用户打开直播间频道后会出现在这里" />
      ) : (
        <div className="border-t border-ink">
          {data.zhibojianChannelStats.map((channel, idx) => (
            <div
              key={channel.channelId}
              className="grid grid-cols-12 items-center gap-3 border-b border-ink/15 py-3 transition-colors hover:bg-paper-tint"
            >
              <span className="col-span-2 font-display text-2xl italic leading-none text-ink md:col-span-1">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <div className="col-span-10 min-w-0 md:col-span-6">
                <p className="truncate font-serif-cn text-base font-bold text-ink">{channel.channelName}</p>
                <p className="mt-0.5 font-mono text-[10px] text-ink-mute">last {formatTimeAgo(channel.lastSeenAt)}</p>
              </div>
              <div className="col-span-6 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">打开</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{channel.opens.toLocaleString()}</p>
              </div>
              <div className="col-span-6 text-right md:col-span-3">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">频道停留</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{formatMs(channel.totalDurMs)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-12 grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section>
          <SectionTitle title="设备分布" caption="按访问设备聚合" />
          {data.deviceDistribution.length === 0 ? (
            <EmptyState title="No Device Data" text="新埋点上报后会显示设备来源" />
          ) : (
            <div className="border-t border-ink">
              {data.deviceDistribution.map((item) => (
                <div
                  key={`${item.deviceType}:${item.os}:${item.browser}`}
                  className="grid grid-cols-12 items-center gap-3 border-b border-ink/15 py-3 transition-colors hover:bg-paper-tint"
                >
                  <div className="col-span-12 min-w-0 sm:col-span-5">
                    <p className="font-serif-cn text-base font-bold text-ink">{labelDevice(item.deviceType)}</p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-ink-mute">
                      {item.os} · {item.browser}
                    </p>
                  </div>
                  <div className="col-span-3 text-right sm:col-span-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">用户</p>
                    <p className="font-mono text-sm font-bold tabular-nums">{item.uniqueUsers.toLocaleString()}</p>
                  </div>
                  <div className="col-span-3 text-right sm:col-span-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">进入</p>
                    <p className="font-mono text-sm font-bold tabular-nums">{item.views.toLocaleString()}</p>
                  </div>
                  <div className="col-span-3 text-right sm:col-span-1">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">点击</p>
                    <p className="font-mono text-sm font-bold tabular-nums">{item.actions.toLocaleString()}</p>
                  </div>
                  <div className="col-span-3 text-right sm:col-span-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">停留</p>
                    <p className="font-mono text-sm font-bold tabular-nums">{formatMs(item.totalDurMs)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section>
          <SectionTitle title="设备兴趣路径" caption="每类设备 Top 5" />
          {Object.keys(devicePathGroups).length === 0 ? (
            <EmptyState title="No Device Paths" text="新埋点上报后会按设备拆分路径" />
          ) : (
            <div className="border-t border-ink">
              {Object.entries(devicePathGroups).map(([deviceType, rows]) => (
                <div key={deviceType} className="border-b border-ink/15 py-3">
                  <p className="mb-2 font-serif-cn text-base font-bold text-ink">{labelDevice(deviceType)}</p>
                  <div className="space-y-1.5">
                    {rows.map((item) => (
                      <div key={`${deviceType}:${item.path}`} className="grid grid-cols-[1fr_auto_auto_auto] gap-2 text-xs">
                        <span className="min-w-0 truncate font-mono text-ink">{item.path}</span>
                        <span className="font-mono tabular-nums text-ink-mute">入 {item.views}</span>
                        <span className="font-mono tabular-nums text-ft-red">点 {item.actions}</span>
                        <span className="font-mono tabular-nums text-ink">{formatMs(item.totalDurMs)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <SectionTitle title="深度用户" caption="按停留、点击、进入次数和最后活跃排序" className="mt-12" />
      {data.dwell.length === 0 ? (
        <EmptyState title="No User Data" text="最近 24 小时内暂无用户行为" />
      ) : (
        <div className="border-t border-ink">
          {data.dwell.map((u, idx) => (
            <Link
              key={u.userId}
              href={`/admin/analytics/users/${u.userId}?days=${days}`}
              className="grid grid-cols-12 items-center gap-3 border-b border-ink/15 py-3 transition-colors hover:bg-paper-tint"
            >
              <span className="col-span-2 font-display text-2xl italic leading-none text-ink md:col-span-1">
                {String(idx + 1).padStart(2, "0")}
              </span>
              <div className="col-span-10 min-w-0 md:col-span-4">
                <div className="flex min-w-0 items-center gap-2">
                  <p className="truncate font-serif-cn text-base text-ink">{userLabel(u.username, u.email)}</p>
                  <span className="shrink-0 border border-ft-red/35 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-ft-red">
                    {stageLabel(u.lifecycleStage)}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[11px] text-ink-mute">
                  last {formatTimeAgo(u.lastSeenAt)}
                  {u.favoritePath ? ` · 偏好 ${u.favoritePath.path}` : ""}
                </p>
              </div>
              <div className="col-span-3 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">停留</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink">{formatMs(u.totalDurMs)}</p>
              </div>
              <div className="col-span-3 text-right md:col-span-1">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">点击</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink-soft">{u.actionCount.toLocaleString()}</p>
              </div>
              <div className="col-span-3 text-right md:col-span-1">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">进入</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink-soft">{u.viewCount.toLocaleString()}</p>
              </div>
              <div className="col-span-3 text-right md:col-span-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">活跃天</p>
                <p className="font-mono text-base font-bold tabular-nums text-ink-soft">{u.activeDays.toLocaleString()}</p>
              </div>
            </Link>
          ))}
        </div>
      )}

      <div className="mt-12 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <SectionTitle title="实时动态" caption={`第 ${data.recent.page}/${data.recent.totalPages} 页，每页 30 条`} noMargin />
        <div className="flex items-center justify-between gap-3 font-mono text-xs text-ink-mute md:justify-end">
          <span className="tabular-nums">
            {recentStart}-{recentEnd} / {data.recent.total.toLocaleString()}
          </span>
          <div className="flex gap-1">
            <button
              onClick={() => setRecentPage((p) => Math.max(1, p - 1))}
              disabled={data.recent.page <= 1 || loading}
              className="inline-flex h-8 w-8 items-center justify-center border border-ink/20 text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="上一页"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              onClick={() => setRecentPage((p) => Math.min(data.recent.totalPages, p + 1))}
              disabled={data.recent.page >= data.recent.totalPages || loading}
              className="inline-flex h-8 w-8 items-center justify-center border border-ink/20 text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="下一页"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="mt-4 border-t border-ink">
        {data.recent.items.length === 0 ? (
          <div className="border-b border-ink/15 py-12 text-center">
            <p className="font-display text-2xl italic text-ink-mute">Quiet</p>
          </div>
        ) : (
          data.recent.items.map((e) => (
            <div
              key={e.id}
              className="grid grid-cols-12 items-center gap-3 border-b border-ink/10 py-2.5 text-sm transition-colors hover:bg-paper-tint"
            >
              <span className="col-span-3 font-mono text-xs tabular-nums text-ink-mute md:col-span-2">
                {formatTimeAgo(e.createdAt)}
              </span>
              <span className="col-span-9 truncate font-mono text-xs text-ink md:col-span-3">
                {userLabel(e.username, e.email)}
              </span>
              <span
                className={`col-span-4 font-mono text-[10px] uppercase tracking-widest md:col-span-2 ${
                  e.eventType === "page_view"
                    ? "text-ink-soft"
                    : e.eventType === "action"
                      ? "text-ft-red"
                      : "text-ink-mute"
                }`}
              >
                {e.eventType}
              </span>
              <span className="col-span-6 truncate font-mono text-xs text-ink md:col-span-4">{e.path}</span>
              <span className="col-span-2 text-right font-mono text-xs tabular-nums text-ink-mute md:col-span-1">
                {e.durationMs ? formatMs(e.durationMs) : ""}
              </span>
            </div>
          ))
        )}
      </div>

      <footer className="mt-12 flex items-baseline justify-between border-t border-ink pt-4">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · Analytics
        </p>
        <p className="font-display text-xs italic text-ink-mute">User behavior is the signal.</p>
      </footer>
    </div>
  );
}

function Metric({ label, value, icon }: { label: string; value: string; icon: ReactNode }) {
  return (
    <div className="px-0 py-5 md:px-6 md:first:pl-0 md:last:pr-0">
      <p className="mb-2 flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
        {icon} {label}
      </p>
      <p className="font-display text-4xl font-black leading-none md:text-5xl">{value}</p>
    </div>
  );
}

function SectionTitle({
  title,
  caption,
  className = "",
  noMargin = false,
}: {
  title: string;
  caption: string;
  className?: string;
  noMargin?: boolean;
}) {
  return (
    <div className={`flex items-baseline justify-between ${noMargin ? "" : "mb-4"} ${className}`}>
      <h2 className="font-serif-cn text-2xl font-bold md:text-3xl">{title}</h2>
      <p className="font-mono text-[11px] uppercase tracking-wider text-ink-mute">{caption}</p>
    </div>
  );
}

function EmptyState({ title, text }: { title: string; text: string }) {
  return (
    <div className="border border-ink py-12 text-center">
      <p className="font-display text-2xl italic text-ink-mute">{title}</p>
      <p className="mt-2 font-serif-cn text-xs text-ink-mute">{text}</p>
    </div>
  );
}
