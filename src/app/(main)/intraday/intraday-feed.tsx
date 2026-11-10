"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Filter, RefreshCw, Search } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import {
  beijingClock,
  beijingDateTime,
  clipText,
  type DigestView,
  type EvidenceRow,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import type { IntradayChannel, IntradayResult } from "@/lib/intraday-signals";
import { IntradayReportCard } from "./intraday-report-card";

/**
 * 盘中交易页。
 *
 * 速度优先：ingest 落库后要尽快在页面上出现，所以这里每 15 秒轮询一次
 * /api/intraday/signals（服务端每次都按「最新一条消息的时间」重新算缓存键，
 * 消息一变缓存就失效）。
 *
 * 状态全部放在这一层（搜索、筛选、折叠、轮询），
 * 卡片只负责排版 —— ShareableCardView 会把卡片渲染两遍
 * （桌面可见版 + 供截图的竖版），状态在外层才不会各走各的。
 */

/** 轮询间隔。 */
const POLL_INTERVAL_MS = 15_000;

type SideFilter = "all" | "buy" | "sell";

interface IntradayFeedProps {
  result: IntradayResult;
  digest: DigestView | null;
}

/** 只有消息集合变了才算「有变化」—— 免得每 15 秒空刷一次。 */
function signature(channels: IntradayChannel[]): string {
  return channels
    .map(
      (channel) =>
        `${channel.channelId}:${channel.buys.map((b) => b.id).join(",")}|${channel.sells
          .map((s) => s.id)
          .join(",")}`,
    )
    .join(";");
}

export function IntradayFeed({ result, digest }: IntradayFeedProps) {
  const [data, setData] = useState(result);
  const [keyword, setKeyword] = useState("");
  const [side, setSide] = useState<SideFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(() => beijingClock());
  const [pollError, setPollError] = useState<string | null>(null);

  const signatureRef = useRef(signature(result.channels));
  const pollingRef = useRef(false);

  const noiseIds = useMemo(() => new Set(digest?.noiseIds ?? []), [digest]);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return data.channels
      .map((channel) => {
        const keepSignal = (content: string) => {
          if (!needle) return true;
          return (
            channel.name.toLowerCase().includes(needle) ||
            content.toLowerCase().includes(needle)
          );
        };
        return {
          ...channel,
          buys: channel.buys.filter((signal) => {
            if (side !== "all" && signal.action !== side) return false;
            return keepSignal(signal.content);
          }),
          sells: channel.sells.filter((signal) => {
            if (side !== "all" && signal.action !== side) return false;
            return keepSignal(signal.content);
          }),
        };
      })
      .filter((channel) => channel.buys.length + channel.sells.length > 0);
  }, [data.channels, keyword, side]);

  /** 证据区：这一页所有消息的命中标记。 */
  const evidenceRows = useMemo<EvidenceRow[]>(() => {
    const rows: EvidenceRow[] = [];
    for (const channel of filtered) {
      for (const signal of [...channel.buys, ...channel.sells]) {
        rows.push({
          id: signal.id,
          time: signal.timeLabel,
          channel: channel.name,
          channelId: channel.channelId,
          matched: signal.matched,
          content: clipText(signal.content, 60),
          noise: noiseIds.has(signal.id),
        });
      }
    }
    return rows;
  }, [filtered, noiseIds]);

  const toggle = (channelId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  /** 拉一轮最新的盘中信号。 */
  const poll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      const res = await fetch("/api/intraday/signals", { cache: "no-store" });
      if (res.status === 401) {
        setPollError("登录已过期，自动刷新已停");
        setAutoRefresh(false);
        return;
      }
      if (!res.ok) return;
      const next = (await res.json()) as IntradayResult;
      const nextSignature = signature(next.channels);
      if (nextSignature !== signatureRef.current) {
        signatureRef.current = nextSignature;
        setData(next);
      }
      setLastUpdated(beijingClock());
      setPollError(null);
    } catch {
      // 网络抖动不打断页面 —— 下一轮继续。
    } finally {
      pollingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void poll();
    }, POLL_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [autoRefresh, poll]);

  const windowLabel = `${beijingDateTime(data.windowStart)} → ${beijingDateTime(data.windowEnd)}`;
  const shareDate = beijingDateTime(data.windowEnd).slice(0, 5);

  return (
    <div className="space-y-4">
      {/* 工具条 */}
      <div className="rounded-xl border border-ink/10 bg-paper p-3 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-pale" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜频道名或内容…"
              className="w-full rounded-lg border border-ink/10 bg-white py-2 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-teal-900 focus:ring-2 focus:ring-teal-900/10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-ink/10 bg-white p-0.5">
              <Filter className="ml-1.5 h-3.5 w-3.5 text-ink-pale" />
              {(
                [
                  ["all", `全部 ${data.totalSignals}`],
                  ["buy", `买入 ${data.buyCount}`],
                  ["sell", `卖出 ${data.sellCount}`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setSide(value)}
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-xs font-medium transition",
                    side === value
                      ? "bg-ink text-paper"
                      : "text-ink-mute hover:bg-paper-tint hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-ink/10 bg-white px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:text-ink">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(event) => setAutoRefresh(event.target.checked)}
                className="h-3.5 w-3.5 accent-[#0f4c4e]"
              />
              自动刷新
            </label>

            <button
              type="button"
              onClick={() => void poll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-white px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:text-ink"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              刷新
            </button>

            <span
              suppressHydrationWarning
              className="font-mono text-[11px] tabular-nums text-ink-pale"
            >
              最近更新 {lastUpdated}
            </span>
          </div>
        </div>
        <p className="mt-2 px-0.5 text-[11px] text-ink-pale">
          每 15 秒拉一次最新信号，消息一落库这里就会更新。
          {pollError ? `（${pollError}）` : ""}
        </p>
      </div>

      <ShareableCardView
        renderCard={({ cardId }) => (
          <IntradayReportCard
            cardId={cardId}
            channels={filtered}
            digest={digest}
            noiseIds={noiseIds}
            evidenceRows={evidenceRows}
            windowLabel={windowLabel}
            isToday={data.isToday}
            buyCount={data.buyCount}
            sellCount={data.sellCount}
            totalSignals={data.totalSignals}
            collapsed={collapsed}
            onToggle={toggle}
          />
        )}
        shareFilename={`${shareDate}-盘中交易.png`}
      />
    </div>
  );
}
