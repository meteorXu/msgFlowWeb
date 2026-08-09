"use client";

import useSWR from "swr";
import {
  ArrowRight,
  BookMarked,
  CalendarClock,
  ExternalLink,
  Link as LinkIcon,
  Loader2,
  Sparkles,
  Volume2,
} from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { LinkifiedText } from "@/components/linkified-text";
import type { ResearchSourceOverview } from "@/lib/research-sources";

async function fetcher(url: string): Promise<ResearchSourceOverview> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function formatMessageTime(iso: string): string {
  return new Date(iso).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clip(text: string, max = 140): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

function LoadingState() {
  return (
    <section className="space-y-4">
      <StatsSkeleton />
      <Card className="border-dashed border-primary/20">
        <CardContent className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          正在加载信源脉络
        </CardContent>
      </Card>
    </section>
  );
}

function StatsSkeleton() {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {["近5日材料", "研报链接", "音频纪要", "最新信源"].map((label) => (
        <div key={label} className="rounded-xl border border-border/60 bg-background p-4 shadow-sm">
          <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{label}</div>
          <div className="mt-3 h-7 w-20 animate-pulse rounded bg-muted" />
        </div>
      ))}
    </div>
  );
}

function StatsCards({ overview }: { overview: ResearchSourceOverview }) {
  const { stats } = overview;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
          <BookMarked className="h-3.5 w-3.5" />
          近5日材料
        </div>
        <div className="mt-2 text-2xl font-bold tabular-nums">{stats.messageCount}</div>
      </div>
      <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
          <LinkIcon className="h-3.5 w-3.5" />
          研报链接
        </div>
        <div className="mt-2 text-2xl font-bold tabular-nums">{stats.linkCount}</div>
      </div>
      <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
          <Volume2 className="h-3.5 w-3.5" />
          音频纪要
        </div>
        <div className="mt-2 text-2xl font-bold tabular-nums">{stats.audioLinkCount}</div>
      </div>
      <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
        <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
          <CalendarClock className="h-3.5 w-3.5" />
          最新信源
        </div>
        <div className="mt-2 text-sm font-semibold">
          {stats.latestUpdateAt ? formatMessageTime(stats.latestUpdateAt) : "-"}
        </div>
      </div>
    </div>
  );
}

export default function ResearchSourceTimelinePanel() {
  const { data, error, isLoading } = useSWR<ResearchSourceOverview>(
    "/api/research/sources",
    fetcher,
    { revalidateOnFocus: false, dedupingInterval: 30_000 },
  );

  if (isLoading) return <LoadingState />;

  if (error || !data) {
    return (
      <section className="space-y-4">
        <StatsSkeleton />
        <Card>
          <CardContent className="py-8 text-sm text-muted-foreground">
            暂时无法读取信源脉络，请稍后刷新。
          </CardContent>
        </Card>
      </section>
    );
  }

  const { channels, timeline } = data;
  return (
    <section className="space-y-4">
      <StatsCards overview={data} />
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">
            Source Timeline
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">原始信源底稿</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            按日期还原卖方研报、机构点评、音频纪要和产业链线索，方便回看每条结论的来源。
          </p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {channels.map((channel) => (
          <div
            key={channel.name}
            className="min-h-[144px] rounded-xl border border-border/70 bg-background px-4 py-3 shadow-sm"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-muted/40 text-sm font-semibold">
                  {channel.icon || channel.name.slice(0, 1)}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-foreground">{channel.name}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {channel.initialized ? "已纳入智库" : "待初始化"}
                  </div>
                </div>
              </div>
              <Badge
                variant="outline"
                className={
                  channel.recentMessageCount > 0
                    ? "shrink-0 border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "shrink-0 border-slate-200 bg-slate-50 text-slate-600"
                }
              >
                {channel.recentMessageCount}
              </Badge>
            </div>

            <div className="mt-3 text-xs leading-5 text-muted-foreground">
              {channel.latestMessageAt
                ? `最近更新 ${formatMessageTime(channel.latestMessageAt)}`
                : "近 5 天暂无更新"}
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium text-slate-400">
                {channel.initialized ? "单频道深度总结" : "暂未开放"}
              </span>
              {channel.initialized && channel.id ? (
                <Link
                  href={`/summary?channelId=${encodeURIComponent(channel.id)}&returnTo=${encodeURIComponent("/research")}`}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-700 transition hover:border-sky-300 hover:bg-sky-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  AI总结
                </Link>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {timeline.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            近 5 天暂无新的智库底稿。
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {timeline.map((group) => (
            <Card key={group.dateKey} className="overflow-hidden border-primary/10">
              <CardHeader className="border-b border-border/60 bg-[linear-gradient(90deg,rgba(2,132,199,0.06),transparent)] pb-4 pt-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <CalendarClock className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold">{group.dateLabel}</h3>
                    <p className="text-xs text-muted-foreground">{group.items.length} 条信源更新</p>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                <div className="divide-y divide-border/60">
                  {group.items.map((item) => (
                    <div
                      key={item.id}
                      className="grid gap-3 px-5 py-4 transition-colors hover:bg-muted/25 md:grid-cols-[190px_minmax(0,1fr)_auto]"
                    >
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-border bg-background text-sm font-semibold text-foreground">
                          {item.channelIcon || item.channelName.slice(0, 1)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-foreground">{item.channelName}</div>
                          <div className="text-xs text-muted-foreground">{formatMessageTime(item.createdAt)}</div>
                        </div>
                      </div>
                      <div className="min-w-0 space-y-2 text-sm leading-6 text-foreground/88">
                        <LinkifiedText text={clip(item.content)} />
                        {item.links.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {item.links.map((link, index) => (
                              <a
                                key={link.id}
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2.5 text-xs font-medium text-sky-800 transition-colors hover:border-sky-300 hover:bg-sky-100"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="truncate">
                                  {link.urlType === "docx" ? "研报原文" : `原始链接 ${index + 1}`}
                                </span>
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="flex items-center md:justify-end">
                        <Link
                          href={`/content/${item.channelId}?messageId=${item.id}`}
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary transition-colors hover:text-primary/80"
                        >
                          查看此条
                          <ArrowRight className="h-3 w-3" />
                        </Link>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  );
}
