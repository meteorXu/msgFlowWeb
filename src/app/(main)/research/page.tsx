/**
 * /(main)/research - 智库专栏(VIP 限定)。
 *
 * 设计目标:
 * - 鉴权:必须登录(由 (main)/layout 强制)
 * - VIP gate:非 VIP 用户看到"开通 VIP"提示,VIP 用户看到频道列表
 * - 服务端渲染(原 client 组件改 server component),减少 hydration 开销
 * - 默认无需逐频道订阅(VIP 通行)
 *
 * 数据:src/lib/research-channels.ts(与 /api/channels/research 同源)
 */

import { auth } from "@/lib/auth";
import { listResearchChannels } from "@/lib/research-channels";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BookMarked, ArrowRight, Library, ShieldCheck, Sparkles } from "lucide-react";
import Link from "next/link";
import ResearchDigestPanel from "./research-digest-panel";

const PALETTES = [
  { from: "from-slate-500/20", to: "to-zinc-400/10", ring: "ring-slate-500/30", text: "text-slate-700" },
  { from: "from-indigo-500/20", to: "to-violet-400/10", ring: "ring-indigo-500/30", text: "text-indigo-700" },
  { from: "from-emerald-500/20", to: "to-teal-400/10", ring: "ring-emerald-500/30", text: "text-emerald-700" },
  { from: "from-amber-500/20", to: "to-yellow-400/10", ring: "ring-amber-500/30", text: "text-amber-700" },
];

function pickPalette(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}

function formatMetaDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const dynamic = "force-dynamic"; // VIP 状态变化要立即生效,不走 ISR 缓存

export default async function ResearchPage() {
  const session = await auth();
  // (main)/layout 已经把未登录用户重定向到 /login,这里 session 一定存在
  const isVip = session?.user?.isVip === true;

  if (!isVip) {
    return <VipGate />;
  }

  const channels = await listResearchChannels();
  return <ResearchList channels={channels} />;
}

function VipGate() {
  return (
    <div className="w-full max-w-3xl mx-auto">
      {/* HERO — VIP 标识 + 价值主张 */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10 mb-6">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-violet-500/5 to-transparent" />
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-3xl pointer-events-none" />

        <div className="relative">
          <div className="flex items-center gap-2 mb-2">
            <Library className="w-4 h-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="w-3 h-3" />
              VIP 限定
            </Badge>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2">
            机构研报与市场深度
          </h1>
          <p className="text-sm md:text-base text-muted-foreground max-w-2xl">
            集中查看 机构研报 / 黑火信息差 / 嗅嗅挖金 等高质量市场信息源
            —— 5 天滚动保留,无需逐频道订阅。
          </p>
        </div>
      </div>

      {/* 价值卡 + CTA */}
      <Card>
        <CardHeader className="pb-2">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            开通智库 VIP,享以下权益
          </h2>
        </CardHeader>
        <CardContent className="space-y-3 pb-6">
          <ul className="text-sm text-muted-foreground space-y-2 leading-relaxed">
            <li className="flex items-start gap-2">
              <span className="text-primary font-semibold mt-0.5">·</span>
              <span>直通 5 个机构 / 深度信息源(机构研报、黑火信息差、嗅嗅挖金 等)</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary font-semibold mt-0.5">·</span>
              <span>无需在 /channels 单独订阅对应频道</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary font-semibold mt-0.5">·</span>
              <span>已开放 LLM 聚合,自动压缩今日主线、重点机会与风险清单</span>
            </li>
            <li className="flex items-start gap-2">
              <span className="text-primary font-semibold mt-0.5">·</span>
              <span>5 天滚动保留,过期消息不堆积(节省存储与算力)</span>
            </li>
          </ul>
          <div className="pt-3 border-t border-border/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <p className="text-xs text-muted-foreground">
              VIP 权限由管理员开通。联系 <span className="font-mono text-foreground">admin@msgflow.vip</span> 申请。
            </p>
            <Link
              href="/channels"
              className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-md text-sm font-medium border border-primary/40 text-primary hover:bg-primary/5 transition-colors whitespace-nowrap"
            >
              先逛逛公开频道
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ResearchList({ channels }: { channels: Awaited<ReturnType<typeof listResearchChannels>> }) {
  return (
    <div className="w-full max-w-5xl mx-auto">
      {/* HERO */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10 mb-8">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-violet-500/5 to-transparent" />
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-3xl pointer-events-none" />

        <div className="relative">
          <div className="flex items-center gap-2 mb-2">
            <Library className="w-4 h-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              智库 · Research
            </p>
            <Badge variant="outline" className="ml-2 gap-1 border-primary/40 text-primary">
              <ShieldCheck className="w-3 h-3" />
              VIP 已开通
            </Badge>
          </div>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight mb-2 flex items-center gap-2">
            <BookMarked className="w-7 h-7 md:w-8 md:h-8 text-primary flex-shrink-0" />
            机构研报与市场深度
          </h1>
          <p className="text-sm md:text-base text-muted-foreground max-w-2xl">
            集中查看机构信息渠道与高质量市场信息源(5 天滚动保留)。
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <div>
              <span className="text-muted-foreground">信源</span>
              <span className="ml-2 text-xl font-bold tabular-nums">
                {channels.length}
                <span className="text-sm font-normal text-muted-foreground"> 个频道</span>
              </span>
            </div>
            <div className="h-4 w-px bg-border" />
            <div>
              <span className="text-muted-foreground">聚合</span>
              <span className="ml-2 text-xl font-bold tabular-nums">
                {channels.reduce((sum, c) => sum + c.subscriberCount, 0).toLocaleString()}
                <span className="text-sm font-normal text-muted-foreground"> 位订阅者</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {channels.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
            暂无智库频道,请稍后再试
          </CardContent>
        </Card>
      ) : (
        <>
          <ResearchDigestPanel />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {channels.map((channel) => {
              const palette = pickPalette(channel.id);
              return (
                <Card
                  key={channel.id}
                  className={`group relative overflow-hidden transition-all hover:shadow-lg hover:-translate-y-0.5 ${
                    !channel.isActive ? "opacity-60" : ""
                  }`}
                >
                  <div className={`h-24 bg-gradient-to-br ${palette.from} ${palette.to} relative`}>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div
                        className={`w-14 h-14 rounded-2xl bg-background shadow-md ring-1 ring-border flex items-center justify-center text-2xl font-semibold ${palette.text}`}
                      >
                        {channel.icon || channel.name.charAt(0)}
                      </div>
                    </div>
                    <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5">
                      <Badge variant="secondary" className="gap-1">
                        <BookMarked className="w-3 h-3" />
                        智库
                      </Badge>
                      {!channel.isActive && <Badge variant="secondary">暂停</Badge>}
                    </div>
                  </div>
                  <CardHeader className="pb-2">
                    <h3 className="text-lg font-semibold leading-tight">{channel.name}</h3>
                  </CardHeader>
                  <CardContent className="space-y-3 pb-4">
                    <p className="text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">
                      {channel.description || "暂无描述"}
                    </p>
                    <div className="flex items-center gap-4 text-xs text-muted-foreground">
                      <span>
                        <span className="font-semibold text-foreground tabular-nums">
                          {channel.subscriberCount.toLocaleString()}
                        </span>{" "}
                        订阅者
                      </span>
                      <span className="text-border">·</span>
                      <span>更新 {formatMetaDate(channel.latestMessageAt)}</span>
                    </div>
                  </CardContent>
                  <div className="px-6 pb-5 flex items-center justify-end">
                    <Link
                      href={`/content/${channel.id}`}
                      className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 h-9 px-3 transition-colors"
                    >
                      查看详情
                      <ArrowRight className="w-3 h-3" />
                    </Link>
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
