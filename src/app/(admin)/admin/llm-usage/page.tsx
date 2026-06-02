"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { ArrowLeft, Bot, MessageSquare, Zap, DollarSign } from "lucide-react";

interface LLMStats {
  overall: {
    callCount: number;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    fileCallCount?: number;
  };
  byChannel: {
    channelId: string | null;
    channelName: string;
    callCount: number;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    models: string[];
  }[];
}

export default function AdminLLMUsagePage() {
  const router = useRouter();
  const [stats, setStats] = useState<LLMStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStats();
  }, []);

  async function fetchStats() {
    try {
      const res = await fetch("/api/admin/llm-usage");
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (error) {
      console.error("获取LLM使用情况失败:", error);
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-ink" />
      </div>
    );
  }

  const callCount = stats?.overall.fileCallCount
    ? stats.overall.fileCallCount
    : stats?.overall.callCount || 0;

  return (
    <div className="w-full bg-paper text-ink">
      <header className="border-b-2 border-ink pb-4 mb-6">
        <button
          onClick={() => router.back()}
          className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-ink-mute hover:text-ink mb-3"
        >
          <ArrowLeft className="w-3 h-3" />
          Back
        </button>
        <div className="flex items-baseline gap-2 mb-2">
          <span className="font-display italic text-ft-red text-lg font-black leading-none">§</span>
          <h1 className="font-serif-cn text-3xl md:text-4xl font-black tracking-tight leading-none">
            LLM 使用统计
          </h1>
        </div>
        <p className="font-serif-cn text-sm text-ink-mute">Token 消耗和 API 调用情况</p>
        {(stats?.overall.fileCallCount ?? 0) > 0 && (
          <p className="font-mono text-[11px] text-amber-600 mt-2">
            注：显示 OCR 文件计数（{stats?.overall.fileCallCount?.toLocaleString()} 次），DB LLMUsage 表 {stats?.overall.callCount.toLocaleString()} 次
          </p>
        )}
      </header>

      {/* Dateline stats */}
      <section className="mb-10 grid grid-cols-2 lg:grid-cols-4 border-y border-ink divide-y lg:divide-y-0 lg:divide-x divide-ink">
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <MessageSquare className="w-3 h-3" /> Calls
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">{callCount.toLocaleString()}</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <Zap className="w-3 h-3" /> Input
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {(stats?.overall.inputTokens || 0).toLocaleString()}
          </p>
          <p className="font-mono text-[10px] text-ink-mute mt-1">tokens</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <Zap className="w-3 h-3" /> Output
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none">
            {(stats?.overall.outputTokens || 0).toLocaleString()}
          </p>
          <p className="font-mono text-[10px] text-ink-mute mt-1">tokens</p>
        </div>
        <div className="py-5 md:px-6 first:md:pl-0 last:md:pr-0">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute mb-2 flex items-center gap-1">
            <DollarSign className="w-3 h-3" /> Cost
          </p>
          <p className="font-display text-4xl md:text-5xl font-black leading-none text-ft-red">
            ${(stats?.overall.cost || 0).toFixed(4)}
          </p>
        </div>
      </section>

      {/* By channel */}
      <div className="flex items-baseline justify-between mb-6">
        <h2 className="font-serif-cn text-2xl md:text-3xl font-bold">
          分频道统计 · By Channel
        </h2>
      </div>

      {stats?.byChannel && stats.byChannel.length > 0 ? (
        <div className="border-t border-ink">
          {stats.byChannel.map((channel, idx) => {
            const num = String(idx + 1).padStart(2, "0");
            return (
              <article key={channel.channelId || "none"} className="border-b border-ink/15 hover:bg-paper-tint transition-colors">
                <div className="grid grid-cols-12 gap-4 py-5 px-1 items-center">
                  <span className="col-span-1 font-display italic text-2xl text-ink leading-none">{num}</span>
                  <div className="col-span-4 min-w-0">
                    <p className="font-serif-cn text-base font-medium text-ink truncate">
                      {channel.channelName}
                    </p>
                    <div className="flex gap-1 mt-1 flex-wrap">
                      {channel.models.map((model) => (
                        <span key={model} className="font-mono text-[10px] uppercase tracking-wider text-ink-mute border border-ink-mute/40 px-1.5 py-0.5">
                          {model}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Calls</p>
                    <p className="font-mono text-lg font-bold text-ink tabular-nums">{channel.callCount.toLocaleString()}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">In / Out</p>
                    <p className="font-mono text-sm text-ink tabular-nums">
                      {channel.inputTokens.toLocaleString()} <span className="text-ink-pale">/</span> {channel.outputTokens.toLocaleString()}
                    </p>
                  </div>
                  <div className="col-span-3 text-right">
                    <p className="font-mono text-[10px] uppercase tracking-wider text-ink-mute">Cost</p>
                    <p className="font-display text-2xl font-black text-ft-red tabular-nums leading-none">
                      ${channel.cost.toFixed(4)}
                    </p>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="border border-ink py-16 text-center">
          <p className="font-display italic text-3xl text-ink-mute mb-2">No Data</p>
          <p className="font-serif-cn text-sm text-ink-mute">当前没有 LLM 调用记录</p>
        </div>
      )}

      <footer className="mt-12 pt-4 border-t border-ink flex items-baseline justify-between">
        <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-mute">
          © 编辑部 · LLM
        </p>
        <p className="font-display italic text-xs text-ink-mute">
          Every token tells a story.
        </p>
      </footer>
    </div>
  );
}
