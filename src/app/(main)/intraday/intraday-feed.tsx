"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Filter, RefreshCw, Search } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import { shouldPollInVisibility, shouldPollLive } from "@/lib/archive-view";
import {
  beijingClock,
  beijingDateTime,
  clipText,
  type DigestView,
  type EvidenceRow,
  type OverrideKind,
  type OverrideTargetChoicePayload,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import { classificationBacklog } from "@/lib/pipeline-freshness";
import type { IntradayAuctionSnapshot } from "@/lib/intraday-auction-types";
import type { IntradayChannel, IntradayResult } from "@/lib/intraday-signals";
import { isSameIntradaySession } from "@/lib/intraday-session-view";
import { filterMovedIntradayMessages } from "@/lib/intraday-message-filter";
import { IntradayReportCard } from "./intraday-report-card";

/**
 * 盘中交易页。
 *
 * 速度优先：ingest 落库后要尽快在页面上出现，所以这里每 15 秒轮询一次
 * /api/intraday/signals（服务端每次都按「最新一条消息的时间」重新算缓存键，
 * 消息一变缓存就失效）。
 *
 * 状态全部放在这一层（搜索、筛选、折叠、轮询、改判），
 * 卡片只负责排版 —— ShareableCardView 会把卡片渲染两遍
 * （桌面可见版 + 供截图的竖版），状态在外层才不会各走各的。
 */

/** 轮询间隔。 */
const POLL_INTERVAL_MS = 15_000;

type SideFilter = "all" | "buy" | "sell";

interface IntradayFeedProps {
  result: IntradayResult;
  /**
   * 看的是历史归档快照。
   *
   * 归档是死的，不会变 —— 轮询实时数据只会把**当天**的内容塞进来，
   * 于是「回看 11-13」看到的是今天的数据。所以历史模式下不轮询。
   */
  isHistorical?: boolean;
  digest: DigestView | null;
  /** 汇总的来源说明（归档那份要标明是哪一天的收盘归档） */
  digestNote?: string | null;
  /** 汇总还没生成时的提示 */
  digestPending?: string | null;
  /** 管理员才能改判分类 —— 普通用户连入口都看不到 */
  isAdmin: boolean;
  /** 这一场的竞价风向标（开盘集合竞价的事实，一天一份） */
  auction?: IntradayAuctionSnapshot | null;
}

/** 改判下拉里的类别。盘中这一页以「买入/卖出」为主。 */
const OVERRIDE_OPTIONS: { kind: OverrideKind; label: string }[] = [
  { kind: "buy", label: "买入" },
  { kind: "sell", label: "卖出" },
  { kind: "watch", label: "关注" },
  { kind: "position", label: "仓位" },
  { kind: "board", label: "板异动" },
  { kind: "experience", label: "个人经验" },
  { kind: "research", label: "研报" },
  { kind: "plan", label: "盘前计划" },
  { kind: "review", label: "复盘" },
  { kind: "noise", label: "噪音" },
];

/** 只有消息集合变了才算「有变化」—— 免得每 15 秒空刷一次。 */
function signature(channels: IntradayChannel[]): string {
  return channels
    .map(
      (channel) =>
        `${channel.channelId}:${channel.buys.map((b) => `${b.id}:${b.action}`).join(",")}|${channel.sells
          .map((s) => `${s.id}:${s.action}`)
          .join(",")}`,
    )
    .join(";");
}

/** 在页面里找到那条消息（桌面可见版和屏外竖版各有一份，取看得见的那份）。 */
function findVisibleMessage(messageId: string): HTMLElement | null {
  const nodes = Array.from(
    document.querySelectorAll<HTMLElement>("[data-msg-id]"),
  ).filter((node) => node.getAttribute("data-msg-id") === messageId);
  const visible = nodes.find((node) => {
    const rect = node.getBoundingClientRect();
    return (
      rect.width > 0 &&
      rect.height > 0 &&
      rect.right > 0 &&
      rect.left < window.innerWidth
    );
  });
  return visible ?? nodes[0] ?? null;
}

export function IntradayFeed({
  result,
  digest,
  digestNote,
  digestPending,
  isAdmin,
  isHistorical = false,
  auction = null,
}: IntradayFeedProps) {
  /**
   * 客户端**不持有服务端的整份数据**。
   *
   * 「我在看哪一场」只有一份事实 —— 服务端（URL 上的 date）。
   * 以前这里是 `useState(result)`，而 useState 的初始值只在首次渲染用一次：
   * 回看换日期 → 服务端给了新 props → 组件并没有重新挂载 →
   * 证据和频道明细还停在第一次加载那天，只有直接读 prop 的汇总结换了。
   *
   * 现在只留「本次轮询拉回来的、且属于同一场」的那一份：
   * 服务端换了日期 → prop 直接生效（不靠 useState 初始化，没有中间态）。
   */
  const [polled, setPolled] = useState<{
    date: string;
    result: IntradayResult;
    auction: IntradayAuctionSnapshot | null;
  } | null>(null);
  const data = polled && polled.date === result.date ? polled.result : result;
  const auctionData =
    polled && polled.date === result.date && polled.auction ? polled.auction : auction;
  const [keyword, setKeyword] = useState("");
  const [side, setSide] = useState<SideFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState(() => beijingClock());
  const [pollError, setPollError] = useState<string | null>(null);
  /**
   * The clock of the page. It is a state and not `Date.now()` in the render,
   * because a render has to be repeatable: the same props have to produce the
   * same picture. The clock moves with the poll.
   */
  const [nowMs, setNowMs] = useState(() => Date.now());
  /** 正在改判的消息 id */
  const [pendingOverride, setPendingOverride] = useState<string | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);
  /** 点证据之后要滚过去的那条消息 */
  const signatureRef = useRef(signature(result.channels));
  const pollingRef = useRef(false);

  const noiseIds = useMemo(() => new Set(digest?.noiseIds ?? []), [digest]);
  const confirmedIds = useMemo(() => new Set(digest?.confirmedIds ?? []), [digest]);
  // 「只看已确认」：模型复核过、判定为确实的那批
  const [onlyConfirmed, setOnlyConfirmed] = useState(false);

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
            if (onlyConfirmed && !confirmedIds.has(signal.id)) return false;
            return keepSignal(signal.content);
          }),
          sells: channel.sells.filter((signal) => {
            if (side !== "all" && signal.action !== side) return false;
            if (onlyConfirmed && !confirmedIds.has(signal.id)) return false;
            return keepSignal(signal.content);
          }),
        };
      })
      .filter((channel) => channel.buys.length + channel.sells.length > 0);
  }, [data.channels, keyword, side, onlyConfirmed, confirmedIds]);

  /**
   * 交易证据：按时间线排（早的在前）。
   *
   * 行的内容：时间 | 频道 | 召回证据 | 原文（截断）。
   */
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
          confirmed: confirmedIds.has(signal.id),
          override: signal.override ?? null,
          side: signal.action === "buy" || signal.action === "sell" ? signal.action : null,
        });
      }
    }
    // Newest first: the timeline opens on the latest signals instead of
    // forcing the reader to scroll to the bottom for what just happened.
    rows.sort((a, b) => b.time.localeCompare(a.time));
    return rows;
  }, [filtered, noiseIds, confirmedIds]);

  const visibleMovedMessages = useMemo(
    () =>
      filterMovedIntradayMessages(data.movedMessages ?? [], {
        keyword,
        side,
        onlyConfirmed,
      }),
    [data.movedMessages, keyword, side, onlyConfirmed],
  );

  const toggle = (channelId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  /** 点证据 → 展开那个频道，再滚到那一条。 */
  const jumpToSignal = (row: EvidenceRow) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.delete(row.channelId);
      return next;
    });
    // Wait for the expanded channel to commit before looking up its message.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        findVisibleMessage(row.id)?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      });
    });
  };

  /** 拉一轮最新的盘中信号。 */
  const poll = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      // 历史模式带着日期问 —— 否则接口给的是**当天**的实时数据，
      // 一刷新就把归档换掉了（自动刷新在历史模式下是关的，
      // 但手点「刷新」还是会走到这里）。
      const url = isHistorical
        ? `/api/intraday/signals?date=${encodeURIComponent(result.date)}`
        : "/api/intraday/signals";
      const res = await fetch(url, { cache: "no-store" });
      if (res.status === 401) {
        setPollError("登录已过期，自动刷新已停");
        setAutoRefresh(false);
        return;
      }
      if (!res.ok) return;
      const next = (await res.json()) as IntradayResult & {
        auction?: IntradayAuctionSnapshot | null;
      };
      // 09:25 前服务端会返回“今天的空场次”；若浏览器还拿着上一场收到的
      // 旧响应，绝不能把它的日期改写成当前页面日期。保留当前空状态，
      // 下一次轮询在 09:25 后会拿到同一天的实时场次。
      if (!isSameIntradaySession(result.date, next)) {
        setLastUpdated(beijingClock());
        setPollError(null);
        return;
      }
      setNowMs(Date.now());
      const nextSignature = signature(next.channels);
      if (nextSignature !== signatureRef.current) {
        signatureRef.current = nextSignature;
        // 记上这场 —— 换了日期就自动作废（prop 直接生效）
        setPolled({
          date: result.date,
          result: next,
          auction: next.auction ?? null,
        });
      }
      setLastUpdated(beijingClock());
      setPollError(null);
    } catch {
      // 网络抖动不打断页面 —— 下一轮继续。
    } finally {
      pollingRef.current = false;
    }
  }, [isHistorical, result.date]);

  useEffect(() => {
    // A hidden tab does not need fresh data. Polling it anyway spends the
    // database on a window nobody looks at; coming back refreshes at once.
    const pollingAllowed = shouldPollLive(isHistorical, autoRefresh);
    if (!pollingAllowed) return;
    let timer: number | null = null;
    const start = () => {
      if (timer !== null) return;
      timer = window.setInterval(() => {
        void poll();
      }, POLL_INTERVAL_MS);
    };
    const stop = () => {
      if (timer === null) return;
      window.clearInterval(timer);
      timer = null;
    };
    const onVisibilityChange = () => {
      if (shouldPollInVisibility(document.visibilityState, pollingAllowed)) {
        void poll();
        start();
      } else {
        stop();
      }
    };
    if (shouldPollInVisibility(document.visibilityState, pollingAllowed)) {
      start();
    }
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [autoRefresh, poll, isHistorical]);

  /** 管理员改判一条消息的分类。 */
  const applyOverride = async (
    messageId: string,
    nextKind: OverrideKind,
    targets?: OverrideTargetChoicePayload,
  ) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch("/api/channel/signal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, kind: nextKind, ...targets }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `改判失败（${res.status}）`);
      }
      // 分类变了，列表要重新拉 —— 顺便把这一轮的时间戳更新掉
      await poll();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "改判失败");
    } finally {
      setPendingOverride(null);
    }
  };

  /** 撤销改判，回到规则判定。 */
  const revertOverride = async (messageId: string) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch(
        `/api/channel/signal-overrides?messageId=${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`撤销失败（${res.status}）`);
      await poll();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "撤销失败");
    } finally {
      setPendingOverride(null);
    }
  };

  /**
   * The page has to be honest about its own freshness.
   *
   * On 2026-12-16 the cron was dead for eighty minutes: the window was
   * complete, the rule version covered every channel, and the page served
   * the morning of the day without a word. The oldest task that is still
   * waiting says exactly that - the classification of the newest messages is
   * behind.
   */
  const behind = useMemo(
    () => (isHistorical ? null : classificationBacklog(data, new Date(nowMs))),
    [data, isHistorical, nowMs],
  );

  const windowLabel = `${beijingDateTime(data.windowStart)} → ${beijingDateTime(data.windowEnd)}`;
  const shareDate = beijingDateTime(data.windowEnd).slice(0, 5);

  return (
    <div className="space-y-4">
      {behind ? (
        <p className="rounded-lg border border-amber-200/70 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          分类落后 {behind.minutes} 分钟
          {behind.count > 0 ? `（还有 ${behind.count} 条在排队）` : ""}
        </p>
      ) : null}
      <ShareableCardView
        renderCard={({ cardId }) => (
          <IntradayReportCard
            cardId={cardId}
            channels={filtered}
            digest={digest}
            digestNote={digestNote}
            digestPending={digestPending}
            noiseIds={noiseIds}
            confirmedIds={confirmedIds}
            evidenceRows={evidenceRows}
            movedMessages={visibleMovedMessages}
            windowLabel={windowLabel}
            isToday={data.isToday}
            buyCount={data.buyCount}
            sellCount={data.sellCount}
            totalSignals={data.totalSignals}
            collapsed={collapsed}
            onToggle={toggle}
            onSelectEvidence={jumpToSignal}
            isAdmin={isAdmin}
            overrideOptions={OVERRIDE_OPTIONS}
            pendingOverride={pendingOverride}
            onOverride={applyOverride}
            onRevertOverride={revertOverride}
            auction={auctionData}
          />
        )}
        shareFilename={`${shareDate}-盘中交易.png`}
        renderExportCard={({ cardId }) => (
          <IntradayReportCard
            cardId={cardId}
            channels={filtered}
            digest={digest}
            digestNote={digestNote}
            digestPending={digestPending}
            noiseIds={noiseIds}
            confirmedIds={confirmedIds}
            evidenceRows={evidenceRows}
            movedMessages={[]}
            windowLabel={windowLabel}
            isToday={data.isToday}
            buyCount={data.buyCount}
            sellCount={data.sellCount}
            totalSignals={data.totalSignals}
            collapsed={collapsed}
            onToggle={toggle}
            onSelectEvidence={jumpToSignal}
            isAdmin={isAdmin}
            overrideOptions={OVERRIDE_OPTIONS}
            pendingOverride={pendingOverride}
            onOverride={applyOverride}
            onRevertOverride={revertOverride}
            exportOnly
          />
        )}
      />

      {/* 工具条整块挪到主要内容下方 —— 搜索仍在这个框框里 */}
      <div className="rounded-lg border border-ink/10 bg-paper px-3 py-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-pale" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜频道名或内容…"
              className="w-full rounded-md border border-ink/10 bg-paper-tint py-2 pl-8 pr-3 text-sm text-ink outline-none transition placeholder:text-ink-pale focus:border-teal-900 focus:ring-2 focus:ring-teal-900/10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-ink/10 bg-paper-tint p-0.5">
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

            <button
              type="button"
              onClick={() => setOnlyConfirmed((prev) => !prev)}
              disabled={confirmedIds.size === 0}
              title={
                confirmedIds.size === 0
                  ? "还没有模型复核结果"
                  : "只显示模型判定为确实的那几条"
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition disabled:opacity-40",
                onlyConfirmed
                  ? "border-teal-900 bg-teal-900 text-paper"
                  : "border-ink/10 bg-paper-tint text-ink-mute hover:border-ink/20 hover:text-ink",
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              只看已确认
              {confirmedIds.size > 0 ? (
                <span className="font-mono text-[10px] opacity-80">{confirmedIds.size}</span>
              ) : null}
            </button>

            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-ink/10 bg-paper-tint px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:bg-paper hover:text-ink">
              <input
                type="checkbox"
                checked={autoRefresh && !isHistorical}
                disabled={isHistorical}
                onChange={(event) => setAutoRefresh(event.target.checked)}
                className="h-3.5 w-3.5 accent-[#0f4c4e] disabled:opacity-40"
              />
              自动刷新
            </label>

            <button
              type="button"
              onClick={() => void poll()}
              className="inline-flex items-center gap-1.5 rounded-md border border-ink/10 bg-paper-tint px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:bg-paper hover:text-ink"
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
        {pollError || overrideError ? (
          <p className="mt-2 px-0.5 text-[11px] text-red-600">
            {pollError ?? overrideError}
          </p>
        ) : null}
      </div>

    </div>
  );
}
