"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { BookMarked, ArrowRight, Library } from "lucide-react";

interface Channel {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  monthlyCost: number;
  isActive: boolean;
  subscriberCount?: number;
  latestMessageAt?: string | null;
}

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

export default function ResearchPage() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchData();
  }, []);

  async function fetchData() {
    try {
      const res = await fetch("/api/channels/research");
      if (res.ok) {
        const data = await res.json();
        setChannels(data);
      }
    } catch (error) {
      console.error("Failed to fetch research channels:", error);
    } finally {
      setLoading(false);
    }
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

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="flex flex-col items-center gap-4">
          <div className="w-8 h-8 border-2 border-muted border-t-foreground rounded-full animate-spin" />
          <p className="text-sm text-muted-foreground">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-5xl mx-auto">
      {/* ============ HERO ============ */}
      <div className="relative overflow-hidden rounded-2xl border border-primary/20 p-8 md:p-10 mb-8">
        <div className="absolute inset-0 bg-gradient-to-br from-indigo-500/10 via-violet-500/5 to-transparent" />
        <div className="absolute -top-12 -right-12 w-48 h-48 rounded-full bg-gradient-to-br from-indigo-500/20 to-violet-500/20 blur-3xl pointer-events-none" />

        <div className="relative">
          <div className="flex items-center gap-2 mb-2">
            <Library className="w-4 h-4 text-primary" />
            <p className="text-xs font-medium uppercase tracking-widest text-primary">
              智库 · Research
            </p>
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
                {channels
                  .reduce((sum, c) => sum + (c.subscriberCount ?? 0), 0)
                  .toLocaleString()}
                <span className="text-sm font-normal text-muted-foreground"> 位订阅者</span>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* ============ EMPTY ============ */}
      {channels.length === 0 && (
        <Card>
          <CardContent className="py-16 text-center text-muted-foreground">
            暂无智库频道,请稍后再试
          </CardContent>
        </Card>
      )}

      {/* ============ LIST ============ */}
      {channels.length > 0 && (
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
                  <h3 className="text-lg font-semibold leading-tight">
                    {channel.name}
                  </h3>
                </CardHeader>
                <CardContent className="space-y-3 pb-4">
                  <p className="text-sm text-muted-foreground line-clamp-2 min-h-[2.5rem]">
                    {channel.description || "暂无描述"}
                  </p>
                  <div className="flex items-center gap-4 text-xs text-muted-foreground">
                    <span>
                      <span className="font-semibold text-foreground tabular-nums">
                        {(channel.subscriberCount ?? 0).toLocaleString()}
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
      )}
    </div>
  );
}
