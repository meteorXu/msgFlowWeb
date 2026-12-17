"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Bot, CalendarDays, FileText, Loader2, Sparkles } from "lucide-react";
import { LinkifiedText } from "@/components/linkified-text";
import { ShareableCardView } from "@/components/shareable-card-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ChannelTodaySummary } from "@/lib/channel-today-summary";
import { cn } from "@/lib/utils";

function normalizeReturnTo(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  return trimmed;
}

function getReturnLabel(returnTo: string | null, channelId: string): string {
  if (!returnTo) return channelId ? "回频道" : "返回";
  if (returnTo.startsWith("/zhibojian")) return "回直播间";
  if (returnTo.startsWith("/research")) return "回智库";
  if (returnTo.startsWith("/digest")) return "回摘要";
  if (returnTo.startsWith("/content")) return "回频道";
  return "返回";
}

function SummarySkeleton() {
  return (
    <div className="space-y-4">
      <div className="rounded-[30px] border border-slate-200 bg-white/92 p-5 shadow-[0_20px_50px_-40px_rgba(15,23,42,0.45)]">
        <div className="h-4 w-28 animate-pulse rounded-full bg-slate-200" />
        <div className="mt-4 h-8 w-52 animate-pulse rounded-full bg-slate-100" />
        <div className="mt-6 space-y-3">
          <div className="h-3 w-full animate-pulse rounded-full bg-slate-100" />
          <div className="h-3 w-11/12 animate-pulse rounded-full bg-slate-100" />
          <div className="h-3 w-10/12 animate-pulse rounded-full bg-slate-100" />
          <div className="h-3 w-9/12 animate-pulse rounded-full bg-slate-100" />
        </div>
      </div>
    </div>
  );
}

function SummaryBody({ content }: { content: string }) {
  const lines = content.replace(/\r/g, "").split("\n");

  return (
    <div className="space-y-3 text-[15px] leading-8 text-slate-800">
      {lines.map((line, index) => {
        const trimmed = line.trim();
        const key = `${index}-${trimmed}`;
        if (!trimmed) return <div key={key} className="h-2" />;
        if (trimmed.startsWith("## ")) {
          return (
            <div key={key} className="pt-3">
              <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold tracking-[0.18em] text-slate-700">
                <Sparkles className="h-3.5 w-3.5 text-sky-700" />
                {trimmed.slice(3)}
              </div>
            </div>
          );
        }
        return (
          <div key={key}>
            <LinkifiedText text={trimmed} className="font-serif-cn" />
          </div>
        );
      })}
    </div>
  );
}

function SummaryCard({
  data,
  cardId,
  desktop = false,
}: {
  data: ChannelTodaySummary;
  cardId?: string;
  desktop?: boolean;
}) {
  const hasContent = Boolean(data.found && data.content.trim());

  return (
    <article
      id={cardId}
      className={cn(
        "mx-auto overflow-hidden rounded-[30px] border border-slate-200/90 bg-[linear-gradient(180deg,#fffef8_0%,#ffffff_18%,#fffdf7_100%)] shadow-[0_28px_80px_-56px_rgba(15,23,42,0.5)] dark:bg-[linear-gradient(180deg,rgba(32,29,23,0.98)_0%,rgba(23,23,23,0.98)_18%,rgba(24,24,24,0.98)_100%)]",
        desktop ? "max-w-3xl" : "max-w-md",
      )}
    >
      <div className="border-b border-slate-200/80 bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.16),transparent_34%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.15),transparent_32%),linear-gradient(180deg,#ffffff_0%,#fffdf8_100%)] px-5 py-5 dark:bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.10),transparent_34%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.10),transparent_32%),linear-gradient(180deg,rgba(23,23,23,0.98)_0%,rgba(28,26,22,0.98)_100%)] sm:px-7">
        <div className="inline-flex items-center gap-2 rounded-full border border-sky-100 bg-white/90 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.22em] text-sky-700">
          <Sparkles className="h-3.5 w-3.5" />
          Channel Summary
        </div>

        <div className="mt-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-sky-100 bg-white text-2xl shadow-sm">
                {data.icon || "M"}
              </div>
              <div className="min-w-0">
                <h1 className="truncate font-serif-cn text-2xl font-black tracking-tight text-slate-950 sm:text-3xl">
                  {data.name}
                </h1>
                <p className="mt-1 text-sm text-slate-500">
                  {data.description || "单频道今日详细总结"}
                </p>
              </div>
            </div>
          </div>

          <div className="hidden shrink-0 text-right text-xs text-slate-500 sm:block">
            <div className="font-medium text-slate-700">{data.messageCount.toLocaleString()} 条材料</div>
            <div className="mt-1">选取 {data.sampledCount.toLocaleString()} 条</div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-3 py-1.5 text-sky-700">
            <CalendarDays className="h-3.5 w-3.5" />
            {data.windowStartLabel} - {data.windowEndLabel}
          </span>
        </div>
      </div>

      <div className="px-5 py-6 sm:px-7">
        {hasContent ? (
          <SummaryBody content={data.content} />
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-sm leading-7 text-slate-500">
            今天这个频道的有效材料较少，或本次详细总结暂未生成成功。你仍然可以回到原频道继续查看。
          </div>
        )}
      </div>
    </article>
  );
}

export default function SummaryPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const channelId = searchParams.get("channelId")?.trim() || "";
  const returnTo = normalizeReturnTo(searchParams.get("returnTo"));
  const [data, setData] = useState<ChannelTodaySummary | null>(null);
  const [loading, setLoading] = useState(Boolean(channelId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!channelId) {
      setData(null);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/summary/channel/${channelId}`);
        if (!res.ok) {
          throw new Error(res.status === 403 ? "没有权限查看这个频道的今日总结" : "今日总结生成失败");
        }
        const json = (await res.json()) as ChannelTodaySummary;
        if (!cancelled) setData(json);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "今日总结生成失败");
          setData(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [channelId]);

  const backLabel = useMemo(() => getReturnLabel(returnTo, channelId), [returnTo, channelId]);
  const shareFilename = useMemo(() => `${data?.name?.trim() || "频道"}-今日总结.png`, [data?.name]);

  function handleBack() {
    if (returnTo) {
      router.push(returnTo);
      return;
    }
    if (typeof window !== "undefined" && document.referrer) {
      try {
        const referrer = new URL(document.referrer);
        if (referrer.origin === window.location.origin && !referrer.pathname.startsWith("/summary")) {
          router.push(`${referrer.pathname}${referrer.search}${referrer.hash}`);
          return;
        }
      } catch {
        // Ignore malformed referrer and continue to the next fallback.
      }
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(channelId ? `/content/${channelId}` : "/research");
  }

  return (
    <div className="relative mx-auto w-full max-w-md px-4 py-6 md:max-w-3xl">
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-64 bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.14),transparent_36%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.13),transparent_32%),linear-gradient(180deg,#fffef8_0%,rgba(255,255,255,0)_100%)] dark:bg-[radial-gradient(circle_at_top_left,rgba(56,189,248,0.08),transparent_36%),radial-gradient(circle_at_top_right,rgba(245,158,11,0.08),transparent_32%),linear-gradient(180deg,rgba(23,23,23,0.96)_0%,rgba(23,23,23,0)_100%)]" />

      <div className="mb-5 flex items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleBack}
          className="rounded-full border-slate-200 bg-white/90 px-4 shadow-sm"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </Button>
      </div>

      {!channelId ? (
        <Card className="rounded-[28px] border-slate-200 bg-white/95 shadow-sm">
          <CardContent className="py-12 text-center text-sm text-slate-500">
            请从直播间或智库频道进入单频道今日总结。
          </CardContent>
        </Card>
      ) : loading ? (
        <SummarySkeleton />
      ) : error ? (
        <Card className="rounded-[28px] border-rose-100 bg-rose-50/85 shadow-sm">
          <CardContent className="py-8 text-sm text-rose-700">{error}</CardContent>
        </Card>
      ) : data ? (
        <div className="space-y-4">
          <ShareableCardView
            renderCard={({ cardId, desktop }) => <SummaryCard data={data} cardId={cardId} desktop={desktop} />}
            shareFilename={shareFilename}
            canShare={Boolean(data.found)}
          />
          <p className="px-1 text-[11px] leading-5 text-slate-400">{data.disclaimer}</p>
        </div>
      ) : null}
    </div>
  );
}
