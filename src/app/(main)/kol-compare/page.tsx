"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { KolCompareCard } from "@/components/kol-compare-card";
import type {
  KolChannelList,
  KolChannelRef,
  KolChannelResult,
  KolCompareResult,
  KolView,
} from "@/lib/kol-compare";

type ChannelRow = KolChannelRef & {
  status: "pending" | "done" | "failed";
};

type Phase = "loading" | "summarizing" | "comparing" | "done" | "error";

const CONCURRENCY = 3;

async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await worker(item);
      }
    }),
  );
}

function partialResult(list: KolChannelList): KolCompareResult {
  return {
    date: list.date,
    found: false,
    summary: "正在逐个提炼频道观点，随后生成跨频道比较。",
    consensus: [],
    divergence: [],
    kolViews: [],
    channelCount: list.channels.length,
    completedChannelCount: 0,
    comparisonReady: false,
    asOf: list.asOf,
    disclaimer: "本内容仅整理频道公开观点，不构成投资建议。市场有风险，决策需独立判断。",
  };
}

export default function KolComparePage() {
  const [phase, setPhase] = useState<Phase>("loading");
  const [rows, setRows] = useState<ChannelRow[]>([]);
  const [activeChannelIds, setActiveChannelIds] = useState<string[]>([]);
  const [data, setData] = useState<KolCompareResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setPhase("loading");
      setRows([]);
      setActiveChannelIds([]);
      setData(null);
      setError(null);

      try {
        const listResponse = await fetch("/api/kol-compare", { cache: "no-store" });
        if (!listResponse.ok) {
          throw new Error(listResponse.status === 401 ? "请先登录后查看。" : "频道列表加载失败。");
        }
        const list = await listResponse.json() as KolChannelList;
        if (cancelled) return;

        setRows(list.channels.map((channel) => ({ ...channel, status: "pending" })));
        setData(partialResult(list));
        if (list.channels.length === 0) {
          setPhase("done");
          return;
        }

        setPhase("summarizing");
        const completed: KolView[] = [];
        await runPool(list.channels, CONCURRENCY, async (channel) => {
          if (cancelled) return;
          setActiveChannelIds((current) => [...current.filter((id) => id !== channel.channelId), channel.channelId]);

          let result: KolChannelResult | null = null;
          try {
            const response = await fetch(
              "/api/kol-compare/channel/" + encodeURIComponent(channel.channelId),
              { cache: "no-store" },
            );
            if (response.ok) result = await response.json() as KolChannelResult;
          } catch {
            result = null;
          }

          setActiveChannelIds((current) => current.filter((id) => id !== channel.channelId));
          if (cancelled) return;
          if (result?.found) {
            completed.push({
              channelId: result.channelId,
              channelName: result.channelName,
              coreView: result.coreView,
              attitude: result.attitude,
              evidence: result.evidence,
              sourceMessageCount: result.sourceMessageCount,
              inputChars: result.inputChars,
              inputTokens: result.inputTokens,
            });
          }
          setRows((current) => current.map((row) =>
            row.channelId === channel.channelId
              ? { ...row, status: result ? "done" : "failed" }
              : row,
          ));
          setData((current) => current ? {
            ...current,
            found: completed.length > 0,
            completedChannelCount: completed.length,
            kolViews: [...completed],
            summary: "已完成 " + completed.length + " 个频道，正在继续整理其余观点。",
          } : current);
        });

        if (cancelled) return;
        if (completed.length === 0) {
          setData((current) => current ? {
            ...current,
            summary: "当前没有成功生成的频道观点，请稍后重试。",
          } : current);
          setPhase("done");
          return;
        }

        setPhase("comparing");
        try {
          const response = await fetch("/api/kol-compare", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ channelIds: completed.map((view) => view.channelId) }),
          });
          if (!response.ok) throw new Error("comparison_failed");
          const result = await response.json() as KolCompareResult;
          if (!cancelled) setData(result);
        } catch {
          if (!cancelled) {
            setError("跨频道比较暂时失败，已完成的频道观点仍可查看。");
            setData((current) => current ? {
              ...current,
              summary: "已整理各频道核心观点；跨频道共识与分歧暂未能稳定生成。",
            } : current);
          }
        }
        if (!cancelled) setPhase("done");
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "观点对比生成失败。");
          setPhase("error");
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const completedCount = rows.filter((row) => row.status !== "pending").length;
  const activeChannels = rows.filter((row) => activeChannelIds.includes(row.channelId));
  const queuedCount = rows.length - completedCount - activeChannels.length;
  const progressPercent = rows.length > 0 ? Math.round((completedCount / rows.length) * 100) : 0;
  const isRunning = phase === "summarizing" || phase === "comparing";

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 md:max-w-3xl">
      <div className="mb-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">大V观点对比</h1>
        <p className="mt-1 text-sm text-slate-500">
          逐个整理订阅频道的核心观点，再比较共识与分歧
        </p>
      </div>

      {phase === "loading" && (
        <div className="flex flex-col items-center justify-center py-20 text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin" />
          <p className="mt-3 text-sm">正在整理订阅频道...</p>
        </div>
      )}

      {isRunning && (
        <section className="mb-4 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <Loader2 className="h-4 w-4 animate-spin" />
            {phase === "comparing"
              ? "正在进行跨频道比较"
              : "正在逐频道分析 " + completedCount + "/" + rows.length}
          </div>
          {phase === "summarizing" && (
            <>
              <p className="mt-1 text-xs text-slate-500">
                已完成 {completedCount}/{rows.length} · 分析中 {activeChannels.length} · 排队 {queuedCount}
              </p>
              {activeChannels.length > 0 && (
                <p className="mt-1 text-xs text-sky-700">
                  正在读取消息并整理上下文：{activeChannels.map((channel) => channel.channelName).join("、")}
                </p>
              )}
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
                role="progressbar"
                aria-label="频道观点分析进度"
                aria-valuemin={0}
                aria-valuemax={rows.length}
                aria-valuenow={completedCount}
              >
                <div
                  className="h-full rounded-full bg-emerald-500 transition-[width] duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </>
          )}
          {phase === "summarizing" && (
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
              {rows.map((row) => (
                <span
                  key={row.channelId}
                  className={
                    row.status === "pending"
                      ? "text-xs text-slate-400"
                      : row.status === "done"
                        ? "text-xs text-emerald-700"
                        : "text-xs text-rose-600"
                  }
                >
                  {row.status === "pending" ? "· " : row.status === "done" ? "✓ " : "× "}
                  {row.channelName}
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      {error && (
        <div className="mb-4 border-l-2 border-rose-500 bg-rose-50 px-3 py-2 text-sm text-rose-700">
          {error}
        </div>
      )}

      {phase === "done" && !data?.found && (
        <div className="border border-gray-200 bg-white p-6 text-center text-sm text-slate-500">
          {data?.summary ?? "当前时间范围内没有足够的频道内容可供比较。"}
        </div>
      )}

      {data?.found && (
        phase === "done" ? (
          <ShareableCardView
            renderCard={({ cardId, desktop }) => (
              <KolCompareCard data={data} cardId={cardId} desktop={desktop} />
            )}
            shareFilename={data.date + "-大V观点对比.png"}
          />
        ) : (
          <KolCompareCard data={data} />
        )
      )}
    </div>
  );
}
