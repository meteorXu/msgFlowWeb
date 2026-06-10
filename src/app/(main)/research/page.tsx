import { auth } from "@/lib/auth";
import { listResearchSourceOverview } from "@/lib/research-sources";
import { isAudioUrl } from "@/lib/message-artifacts";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  ArrowRight,
  BookMarked,
  CalendarClock,
  ExternalLink,
  Library,
  Link as LinkIcon,
  ShieldCheck,
  Sparkles,
  Volume2,
} from "lucide-react";
import Link from "next/link";
import ResearchDigestPanel from "./research-digest-panel";
import { RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";
import { LinkifiedText } from "@/components/linkified-text";

export const dynamic = "force-dynamic";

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
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

type ResearchSourceOverview = Awaited<ReturnType<typeof listResearchSourceOverview>>;

function buildResearchStats(timeline: ResearchSourceOverview["timeline"]) {
  const items = timeline.flatMap((group) => group.items);
  const links = items.flatMap((item) => item.links);
  const latestUpdate = items
    .map((item) => item.createdAt)
    .sort()
    .at(-1);

  return {
    messageCount: items.length,
    linkCount: links.length,
    audioLinkCount: links.filter((link) => isAudioUrl(link.url)).length,
    latestUpdate,
  };
}

export default async function ResearchPage() {
  const session = await auth();
  const isVip = session?.user?.isVip === true;

  if (!isVip) {
    return <VipGate />;
  }

  const sourceOverview = await listResearchSourceOverview();
  const stats = buildResearchStats(sourceOverview.timeline);

  return <ResearchList sourceOverview={sourceOverview} stats={stats} />;
}

function VipGate() {
  return (
    <div className="mx-auto w-full max-w-3xl">
      <div className="relative mb-6 overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-violet-500/5 to-transparent" />
        <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-3xl" />

        <div className="relative">
          <div className="mb-2 flex items-center gap-2">
            <Library className="h-4 w-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="h-3 w-3" />
              VIP 限定
            </Badge>
          </div>
          <h1 className="mb-2 text-3xl font-bold tracking-tight md:text-4xl">
            机构信息与市场深度
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
            集中跟踪机构研判、产业链线索、主题催化与市场情绪，附带聚合摘要与信源脉络回溯。
          </p>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Sparkles className="h-4 w-4 text-primary" />
            开通智库 VIP，享以下权益
          </h2>
        </CardHeader>
        <CardContent className="space-y-3 pb-6">
          <ul className="space-y-2 text-sm leading-relaxed text-muted-foreground">
            <li>直达多类机构级研究信源，无需逐个订阅。</li>
            <li>支持今日智库聚合，自动提炼交易主线、催化因素、风险敞口与跟踪清单。</li>
            <li>支持最近 5 天信源脉络回溯，快速定位每个研究信源的原始信息底稿。</li>
            <li>保留 5 天滚动内容，降低低效噪声堆积。</li>
          </ul>
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            智库 VIP 年费 {RESEARCH_VIP_ANNUAL_COST.toLocaleString()} 积分，开通后按高级 VIP 权限访问智库频道。
          </div>
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              VIP 权限由管理员开通。联系 <span className="font-mono text-foreground">admin@msgflow.vip</span> 申请。
            </p>
            <Link
              href="/channels"
              className="inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-primary/40 px-4 text-sm font-medium text-primary transition-colors hover:bg-primary/5"
            >
              先逛公开频道
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ResearchList({
  sourceOverview,
  stats,
}: {
  sourceOverview: ResearchSourceOverview;
  stats: ReturnType<typeof buildResearchStats>;
}) {
  return (
    <div className="mx-auto w-full max-w-5xl">
      <div className="relative mb-8 overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_left,rgba(14,116,144,0.14),transparent_38%),linear-gradient(135deg,rgba(15,23,42,0.04),rgba(129,140,248,0.06),transparent)]" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-48 bg-[linear-gradient(180deg,transparent,rgba(99,102,241,0.09),transparent)]" />

        <div className="relative">
          <div className="mb-2 flex items-center gap-2">
            <Library className="h-4 w-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="h-3 w-3" />
              VIP 已开通
            </Badge>
          </div>

          <h1 className="mb-2 flex items-center gap-2 text-3xl font-bold tracking-tight md:text-4xl">
            <BookMarked className="h-7 w-7 flex-shrink-0 text-primary md:h-8 md:w-8" />
            机构信息与市场深度
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground md:text-base">
            上方查看今日智库聚合，下方按信源脉络回溯各研究频道的原始信息流。
          </p>

          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
              <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                <BookMarked className="h-3.5 w-3.5" />
                近5日消息
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{stats.messageCount}</div>
            </div>
            <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
              <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                <LinkIcon className="h-3.5 w-3.5" />
                原始链接
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{stats.linkCount}</div>
            </div>
            <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
              <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                <Volume2 className="h-3.5 w-3.5" />
                音频材料
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">{stats.audioLinkCount}</div>
            </div>
            <div className="rounded-xl border border-white/50 bg-white/70 p-4 backdrop-blur">
              <div className="flex items-center gap-1.5 text-xs uppercase tracking-[0.18em] text-muted-foreground">
                <CalendarClock className="h-3.5 w-3.5" />
                最近更新
              </div>
              <div className="mt-2 text-sm font-semibold">
                {stats.latestUpdate ? formatMessageTime(stats.latestUpdate) : "—"}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="space-y-8">
        <ResearchDigestPanel />
        <SourceTimeline sourceOverview={sourceOverview} />
      </div>
    </div>
  );
}

function SourceTimeline({
  sourceOverview,
}: {
  sourceOverview: ResearchSourceOverview;
}) {
  const { channels, timeline } = sourceOverview;
  return (
    <section className="space-y-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">
            Source Timeline
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">信源脉络回溯</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            按日期归档各智库信源的新增材料，用于校验聚合结论背后的原始信息底稿。
          </p>
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-4">
        {channels.map((channel) => (
          <div
            key={channel.name}
            className="min-h-[108px] rounded-lg border border-border/70 bg-background px-4 py-3 shadow-sm"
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
          </div>
        ))}
      </div>

      {timeline.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            近 5 天暂无智库信源更新。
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
