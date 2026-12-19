"use client";

import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, LineChart, Loader2, Target, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type {
  PaperConfirmedSignal,
  PaperHoldingsReportEntry,
  PaperHoldingsSnapshotView,
  PaperPerformancePosition,
  PaperPerformanceResponse,
  PaperPerformanceTrade,
  PaperPerformanceUnfilledSellIntent,
  PaperPerformanceWindow,
} from "@/lib/paper-performance";

function formatPnl(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "-";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toLocaleString("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPercent(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(value * 100).toFixed(2)}%`;
}

function formatPrice(value: number): string {
  return value.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

function formatDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function pnlTone(value: number | null | undefined): string {
  if (value == null || value === 0) return "text-gray-700";
  return value > 0 ? "text-rose-600" : "text-emerald-700";
}

/** The confirmed-signals tab: the channel's confirmed buy/sell verdicts. */
function ConfirmedSignalsView({
  signals,
  loading,
  failed,
  isAdmin,
  onOverride,
}: {
  signals: PaperConfirmedSignal[];
  loading: boolean;
  failed: boolean;
  isAdmin: boolean;
  onOverride: (messageId: string, kind: "buy" | "sell" | "noise" | "plan" | "review" | null) => Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    );
  }
  if (failed) {
    return (
      <Card className="p-12 text-center">
        <AlertCircle className="mx-auto mb-3 h-8 w-8 text-gray-300" />
        <h3 className="text-base font-medium text-gray-900">信号加载失败</h3>
        <p className="mt-1 text-sm text-gray-500">请稍后重试。</p>
      </Card>
    );
  }
  if (signals.length === 0) {
    return (
      <Card className="p-12 text-center">
        <Target className="mx-auto mb-3 h-8 w-8 text-gray-300" />
        <h3 className="text-base font-medium text-gray-900">暂无已确认信号</h3>
        <p className="mt-1 text-sm text-gray-500">
          通过盘中 LLM 复核或人工改判确认的买卖信号会出现在这里。
        </p>
      </Card>
    );
  }

  const handle = async (messageId: string, kind: "buy" | "sell" | "noise" | "plan" | "review" | null) => {
    setPending(messageId);
    try {
      await onOverride(messageId, kind);
    } finally {
      setPending(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <ul className="divide-y divide-gray-100">
        {signals.map((signal) => (
          <li key={signal.id} className="px-4 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      signal.side === "buy"
                        ? "bg-red-50 text-red-600"
                        : "bg-emerald-50 text-emerald-600"
                    }`}
                  >
                    {signal.side === "buy" ? <TrendingUp className="h-3 w-3" /> : null}
                    {signal.side === "buy" ? "买入" : "卖出"}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-gray-400">
                    {new Date(signal.signalAt).toLocaleString("zh-CN")}
                  </span>
                  <Badge variant={signal.confirmation === "manual_override" ? "default" : "secondary"}>
                    {signal.confirmation === "manual_override" ? "人工确认" : "LLM 复核"}
                  </Badge>
                  {signal.override ? (
                    <Badge variant="secondary">改判：{signal.override}</Badge>
                  ) : null}
                </div>
                <p className="mt-2 text-sm leading-6 text-gray-700">{signal.content}</p>
              </div>
              {isAdmin ? (
                <div className="flex flex-shrink-0 flex-col items-end gap-1">
                  <span className="text-[10px] uppercase tracking-wider text-gray-400">改判</span>
                  <div className="flex gap-1">
                    {(["buy", "sell", "noise"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        disabled={pending === signal.id}
                        onClick={() => void handle(signal.messageId, kind)}
                        className={`rounded border px-1.5 py-0.5 text-[11px] transition disabled:opacity-40 ${
                          signal.override === kind
                            ? "border-sky-600 bg-sky-50 text-sky-700"
                            : "border-gray-200 text-gray-500 hover:border-gray-300 hover:text-gray-800"
                        }`}
                      >
                        {kind === "buy" ? "买入" : kind === "sell" ? "卖出" : "噪音"}
                      </button>
                    ))}
                    {signal.override ? (
                      <button
                        type="button"
                        disabled={pending === signal.id}
                        onClick={() => void handle(signal.messageId, null)}
                        className="rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-400 transition hover:border-gray-300 hover:text-gray-700 disabled:opacity-40"
                      >
                        撤销
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Metric({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border-l border-gray-200 px-3 py-2 first:border-l-0">
      <p className="text-xs text-gray-500">{label}</p>
      <p className={`mt-1 font-semibold tabular-nums ${tone ?? "text-gray-900"}`}>{value}</p>
    </div>
  );
}

function TradeRow({ trade }: { trade: PaperPerformanceTrade }) {
  return (
    <div className="grid gap-3 border-b border-gray-100 px-4 py-4 last:border-b-0 md:grid-cols-[minmax(120px,1.2fr)_90px_110px_110px_100px_100px_90px] md:items-center">
      <div className="min-w-0">
        <p className="font-medium text-gray-900">{trade.name}</p>
        <p className="text-xs tabular-nums text-gray-500">{trade.code}</p>
        <p className="mt-1 text-[11px] leading-5 text-gray-400">
          买入 {formatDate(trade.entryAt)}
          <br />
          卖出 {formatDate(trade.exitAt)}
        </p>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">数量</span>
        <span className="tabular-nums text-gray-800">{trade.qty.toLocaleString("zh-CN")} 股</span>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">买入价</span>
        <span className="tabular-nums text-gray-800">{formatPrice(trade.entryPrice)}</span>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">卖出价</span>
        <span className="tabular-nums text-gray-800">{formatPrice(trade.exitPrice)}</span>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">毛盈亏</span>
        <span className={`tabular-nums ${pnlTone(trade.grossPnl)}`}>{formatPnl(trade.grossPnl)}</span>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">净盈亏</span>
        <span className={`font-semibold tabular-nums ${pnlTone(trade.pnl)}`}>
          {formatPnl(trade.pnl)}
        </span>
        <span className="block text-[11px] tabular-nums text-gray-400">
          费用 {formatPnl(-(trade.buyFee + trade.sellFee))}
        </span>
      </div>
      <div className="flex justify-between text-sm md:block">
        <span className="text-gray-500 md:hidden">收益率</span>
        <span className={`tabular-nums ${pnlTone(trade.pnl)}`}>{formatPercent(trade.returnRate)}</span>
      </div>
    </div>
  );
}

function unfilledSellReason(intent: PaperPerformanceUnfilledSellIntent): string {
  switch (intent.status) {
    case "rejected_limit_down":
      return "跌停无法卖出";
    case "rejected_suspended":
      return "停牌无法卖出";
    case "rejected_t_plus_one":
      return "T+1 可卖数量不足";
    case "rejected_no_quote":
      return "缺少可用成交报价";
    case "rejected_unverifiable_limit":
      return "涨跌停状态无法核实";
    case "rejected_lot":
      return "可卖数量不足一手";
    default:
      return intent.rejectReason ? `规则未成交：${intent.rejectReason}` : "规则未成交";
  }
}

function PositionRow({
  position,
  unfilledSellIntent,
}: {
  position: PaperPerformancePosition;
  unfilledSellIntent?: PaperPerformanceUnfilledSellIntent;
}) {
  return (
    <div className="grid gap-3 border-b border-gray-100 px-4 py-3 text-sm last:border-b-0 md:grid-cols-[minmax(120px,1.4fr)_100px_100px_100px_110px_90px] md:items-center">
      <div>
        <p className="font-medium text-gray-900">{position.name}</p>
        <p className="text-xs tabular-nums text-gray-500">{position.code}</p>
        {position.openedAt ? (
          <p className="mt-1 text-[11px] leading-5 text-gray-400">
            建仓 {formatDate(position.openedAt)}
            {position.entryBatches > 1 && position.lastEntryAt
              ? ` · ${position.entryBatches} 批，最近加仓 ${formatDate(position.lastEntryAt)}`
              : ""}
          </p>
        ) : (
          <p className="mt-1 text-[11px] text-gray-400">建仓时间暂无记录</p>
        )}
        {unfilledSellIntent ? (
          <div className="mt-2 flex items-start gap-1.5 text-[11px] leading-5 text-amber-700">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              卖出意图未成交 · {unfilledSellReason(unfilledSellIntent)}
              <br />
              <span className="text-amber-600/80">{formatDate(unfilledSellIntent.createdAt)}</span>
            </span>
          </div>
        ) : (
          <p className="mt-2 text-[11px] leading-5 text-gray-400">暂无未成交卖出记录</p>
        )}
      </div>
      <div className="flex justify-between md:block">
        <span className="text-gray-500 md:hidden">持仓</span>
        <span className="tabular-nums">{position.qty.toLocaleString("zh-CN")} 股</span>
      </div>
      <div className="flex justify-between md:block">
        <span className="text-gray-500 md:hidden">成本</span>
        <span className="tabular-nums">{formatPrice(position.avgCost)}</span>
      </div>
      <div className="flex justify-between md:block">
        <span className="text-gray-500 md:hidden">最新价</span>
        <span className="tabular-nums">{position.lastPrice == null ? "-" : formatPrice(position.lastPrice)}</span>
      </div>
      <div className="flex justify-between md:block">
        <span className="text-gray-500 md:hidden">浮动盈亏</span>
        <span className={`tabular-nums ${pnlTone(position.unrealizedPnl)}`}>
          {formatPnl(position.unrealizedPnl)}
        </span>
      </div>
      <div className="flex justify-between md:block">
        <span className="text-gray-500 md:hidden">收益率</span>
        <span className={`tabular-nums ${pnlTone(position.unrealizedPnl)}`}>
          {formatPercent(position.returnRate)}
        </span>
      </div>
    </div>
  );
}

function HoldingsEntryRow({ entry, tone }: { entry: PaperHoldingsReportEntry; tone: string }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
      <div className="min-w-0">
        <span className="font-medium text-gray-900">{entry.name}</span>
        <span className="ml-2 text-xs tabular-nums text-gray-500">{entry.code}</span>
        <p className="mt-0.5 text-[11px] leading-4 text-gray-400">{entry.note}</p>
      </div>
      <span className={`shrink-0 text-xs font-medium ${tone}`}>{entry.deskQty.toLocaleString("zh-CN")} 股</span>
    </div>
  );
}

function HoldingsSnapshotSection({ snapshot }: { snapshot: PaperHoldingsSnapshotView }) {
  const divergent =
    snapshot.report.toClose.length +
    snapshot.report.divergeMissing.length +
    snapshot.report.divergeExtra.length;
  return (
    <div className="border-t border-gray-100 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="text-xs text-gray-500">
          <span className="font-medium text-gray-700">{snapshot.sessionDate || "未标日期"}</span>
          {snapshot.signalAt && <span className="ml-2">{formatDate(snapshot.signalAt)}</span>}
          <span className="ml-2">
            {snapshot.policy === "auto_close" ? "自动对账" : "仅报告（dry-run）"}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {snapshot.report.matches > 0 && (
            <Badge variant="secondary">{snapshot.report.matches} 只一致</Badge>
          )}
          {divergent > 0 ? (
            <Badge className="border-amber-300 bg-amber-50 text-amber-700" variant="outline">
              {divergent} 处分歧
            </Badge>
          ) : (
            <Badge className="border-emerald-300 bg-emerald-50 text-emerald-700" variant="outline">
              账本与声明一致
            </Badge>
          )}
        </div>
      </div>
      {(snapshot.report.toClose.length > 0 ||
        snapshot.report.divergeMissing.length > 0 ||
        snapshot.report.divergeExtra.length > 0) && (
        <div className="divide-y divide-gray-50 border-t border-gray-50">
          {snapshot.report.toClose.length > 0 && (
            <div>
              <p className="bg-rose-50/60 px-4 py-1.5 text-[11px] font-medium text-rose-700">
                KOL 声明已卖出（账本可对上{snapshot.appliedCloses.length > 0 ? "，已平仓" : "，dry-run 未动账本"}）
              </p>
              {snapshot.report.toClose.map((entry) => (
                <HoldingsEntryRow key={entry.code} entry={entry} tone="text-rose-600" />
              ))}
            </div>
          )}
          {snapshot.report.divergeMissing.length > 0 && (
            <div>
              <p className="bg-amber-50/60 px-4 py-1.5 text-[11px] font-medium text-amber-700">
                账本持有但声明未提（保留，可能是别的账户）
              </p>
              {snapshot.report.divergeMissing.map((entry) => (
                <HoldingsEntryRow key={entry.code} entry={entry} tone="text-amber-700" />
              ))}
            </div>
          )}
          {snapshot.report.divergeExtra.length > 0 && (
            <div>
              <p className="bg-sky-50/60 px-4 py-1.5 text-[11px] font-medium text-sky-700">
                声明持有但账本没有（不会据此买入）
              </p>
              {snapshot.report.divergeExtra.map((entry) => (
                <HoldingsEntryRow key={entry.code} entry={entry} tone="text-sky-700" />
              ))}
            </div>
          )}
        </div>
      )}
      {snapshot.unresolvedNames.length > 0 && (
        <p className="px-4 py-2 text-[11px] text-gray-400">
          未能唯一识别的名称（不处理）：{snapshot.unresolvedNames.join("、")}
        </p>
      )}
    </div>
  );
}

export function PaperPerformancePanel({
  channelId,
  view = "performance",
  isAdmin = false,
}: {
  channelId: string;
  /** "performance" renders the desk book; "signals" renders confirmed signals. */
  view?: "performance" | "signals";
  isAdmin?: boolean;
}) {
  const [days, setDays] = useState<PaperPerformanceWindow>(30);
  const [data, setData] = useState<PaperPerformanceResponse | null>(null);
  const [dataDays, setDataDays] = useState<PaperPerformanceWindow | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/paper/channels/${encodeURIComponent(channelId)}/trades?days=${days}&limit=50`,
          { signal: controller.signal },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const next: PaperPerformanceResponse = await res.json();
        if (!controller.signal.aborted) {
          setData(next);
          setDataDays(days);
          setFailed(false);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("paper performance fetch failed:", error);
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [channelId, days]);

  const currentData = dataDays === days ? data : null;
  const currentLoading = loading || currentData === null;

  async function loadMore() {
    if (!currentData?.nextCursor || !currentData.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetch(
        `/api/paper/channels/${encodeURIComponent(channelId)}/trades?days=${days}&limit=50&cursor=${encodeURIComponent(currentData.nextCursor)}`,
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next: PaperPerformanceResponse = await res.json();
      setData((current) =>
        current
          ? {
              ...next,
              trades: [...current.trades, ...next.trades],
              openPositions: current.openPositions,
              unfilledSellIntents: current.unfilledSellIntents,
              holdingsSnapshots: current.holdingsSnapshots,
            }
          : next,
      );
    } catch (error) {
      console.error("paper performance load more failed:", error);
    } finally {
      setLoadingMore(false);
    }
  }

  async function applySignalOverride(messageId: string, kind: "buy" | "sell" | "noise" | "plan" | "review" | null) {
    try {
      const res = await fetch("/api/channel/signal-overrides", {
        method: kind ? "POST" : "DELETE",
        headers: kind ? { "Content-Type": "application/json" } : undefined,
        body: kind ? JSON.stringify({ messageId, kind }) : undefined,
        ...(kind ? {} : {}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // Refresh the panel so the confirmation badge reflects the new verdict.
      setData(null);
      setDataDays(null);
      setLoading(true);
      const next = await fetch(
        `/api/paper/channels/${encodeURIComponent(channelId)}/trades?days=${days}&limit=50`,
      );
      if (next.ok) {
        const body: PaperPerformanceResponse = await next.json();
        setData(body);
        setDataDays(days);
      }
    } catch (error) {
      console.error("signal override failed:", error);
    } finally {
      setLoading(false);
    }
  }

  if (view === "signals") {
    return (
      <ConfirmedSignalsView
        signals={currentData?.confirmedSignals ?? []}
        loading={currentLoading}
        failed={failed}
        isAdmin={isAdmin}
        onOverride={applySignalOverride}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-gray-900">统计窗口</span>
          <div className="inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5">
            {([30, 90] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setDays(value)}
                className={`h-8 rounded-md px-3 text-sm transition-colors ${
                  days === value
                    ? "bg-paper font-medium text-ink"
                    : "text-gray-500 hover:text-gray-800"
                }`}
              >
                {value} 天
              </button>
            ))}
          </div>
        </div>
        {currentData && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <Badge variant={currentData.summary.rankable ? "default" : "secondary"}>
              {currentData.summary.rankable && currentData.summary.rank
                ? `模拟盘第 ${currentData.summary.rank} 名`
                : "样本不足，不参与排名"}
            </Badge>
            {currentData.summary.updatedAt && <span>快照 {formatDate(currentData.summary.updatedAt)}</span>}
          </div>
        )}
      </div>

      {currentLoading && !failed ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      ) : failed || !currentData ? (
        <Card className="p-12 text-center">
          <LineChart className="mx-auto mb-3 h-8 w-8 text-gray-300" />
          <h3 className="text-base font-medium text-gray-900">战绩明细加载失败</h3>
          <p className="mt-1 text-sm text-gray-500">请稍后重试。</p>
        </Card>
      ) : (
        <>
          <section className="border-y border-ink/10 py-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-gray-900">盈亏汇总</h3>
                <p className="mt-1 text-xs text-gray-500">
                  {currentData.summary.trades} 笔已平仓 · {currentData.summary.filledOrders} 笔成交订单 · {currentData.summary.rejectedOrders} 笔未成交订单
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-gray-500">净盈亏</p>
                <p className={`text-2xl font-bold tabular-nums ${pnlTone(currentData.summary.totalPnl)}`}>
                  {formatPnl(currentData.summary.totalPnl)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 overflow-hidden rounded-md border border-ink/10 sm:grid-cols-3 lg:grid-cols-6">
              <Metric label="胜率" value={formatPercent(currentData.summary.winRate)} />
              <Metric label="平均每笔" value={formatPnl(currentData.summary.averagePnl)} tone={pnlTone(currentData.summary.averagePnl)} />
              <Metric label="最大盈利" value={formatPnl(currentData.summary.largestWin)} tone={pnlTone(currentData.summary.largestWin)} />
              <Metric label="最大亏损" value={formatPnl(currentData.summary.largestLoss)} tone={pnlTone(currentData.summary.largestLoss)} />
              <Metric label="总费用" value={formatPnl(-currentData.summary.totalFees)} tone="text-gray-700" />
              <Metric label="毛盈亏" value={formatPnl(currentData.summary.totalGrossPnl)} tone={pnlTone(currentData.summary.totalGrossPnl)} />
              <Metric label="盈亏比" value={currentData.summary.profitFactor == null ? "-" : currentData.summary.profitFactor.toFixed(2)} />
              <Metric label="单笔期望" value={formatPnl(currentData.summary.expectancy)} tone={pnlTone(currentData.summary.expectancy)} />
              <Metric label="最大回撤" value={formatPercent(currentData.summary.maxDrawdown)} />
              <Metric label="无持仓卖出" value={`${currentData.summary.orphanSells} 次`} />
              <Metric label="盈利笔数" value={`${currentData.summary.wins} 笔`} />
              <Metric label="亏损笔数" value={`${currentData.summary.trades - currentData.summary.wins} 笔`} />
            </div>
          </section>

          <section className="rounded-lg border border-sky-200 bg-sky-50/60 px-4 py-3 text-xs leading-6 text-sky-950">
            <p className="font-medium">盈亏是怎么算出来的</p>
            <p>
              模拟盘只消费最终确认的买入/卖出信号；人工改判为买入或卖出同样生效。盘前计划、复盘、研报、关注、仓位、板异动、个人经验和噪音不建仓。
            </p>
            <p>
              数据来自模拟盘 FIFO 已平仓账本：毛盈亏 =（卖出成交价 - 买入成交价）× 数量；净盈亏 = 毛盈亏 - 买入费用 - 卖出费用；收益率 = 净盈亏 ÷（买入价 × 数量 + 买入费用）。
            </p>
            <p>
              {currentData.summary.windowDays} 天窗口按最近一次评分快照时间向前截取；无持仓卖出只记录为异常，不进入盈亏。未平仓持仓单独按最新价展示，不计入已实现盈亏。
            </p>
          </section>

          <section className="overflow-hidden rounded-lg border border-ink/10 bg-paper">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
              <div>
                <h3 className="inline-flex items-center gap-2 text-base font-semibold text-gray-900">
                  <TrendingUp className="h-4 w-4 text-sky-600" />
                  未平仓持仓
                </h3>
                <p className="mt-1 text-xs text-gray-500">
                  按最新可用价格计算浮动盈亏，不计入已实现盈亏。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary">{currentData.openPositions.length} 个</Badge>
                {currentData.unfilledSellIntents.length > 0 && (
                  <Badge className="border-amber-300 bg-amber-50 text-amber-700" variant="outline">
                    {currentData.unfilledSellIntents.length} 笔卖出未成交
                  </Badge>
                )}
              </div>
            </div>
            {currentData.openPositions.length > 0 ? (
              <>
                <div className="hidden grid-cols-[minmax(120px,1.4fr)_100px_100px_100px_110px_90px] gap-3 border-b border-gray-100 px-4 py-2 text-xs text-gray-500 md:grid">
                  <span>标的 / 建仓时间</span>
                  <span>持仓</span>
                  <span>成本</span>
                  <span>最新价</span>
                  <span>浮动盈亏</span>
                  <span>收益率</span>
                </div>
                {currentData.openPositions.map((position) => (
                  <PositionRow
                    key={position.code}
                    position={position}
                    unfilledSellIntent={currentData.unfilledSellIntents.find(
                      (intent) => intent.code === position.code,
                    )}
                  />
                ))}
              </>
            ) : (
              <div className="flex items-center gap-3 px-4 py-8 text-sm text-gray-500">
                <TrendingUp className="h-5 w-5 text-gray-300" />
                当前没有未平仓持仓
              </div>
            )}
          </section>

          {currentData.holdingsSnapshots.length > 0 && (
            <section className="overflow-hidden rounded-lg border border-ink/10 bg-paper">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
                <div>
                  <h3 className="inline-flex items-center gap-2 text-base font-semibold text-gray-900">
                    <AlertCircle className="h-4 w-4 text-amber-600" />
                    持仓声明对账
                  </h3>
                  <p className="mt-1 text-xs text-gray-500">
                    KOL 的持仓总结与模拟盘账本的对照；dry-run 只出报告，不动账本。
                  </p>
                </div>
                <Badge variant="secondary">{currentData.holdingsSnapshots.length} 条声明</Badge>
              </div>
              <div>
                {currentData.holdingsSnapshots.map((snapshot) => (
                  <HoldingsSnapshotSection key={snapshot.id} snapshot={snapshot} />
                ))}
              </div>
            </section>
          )}

          <section className="overflow-hidden rounded-lg border border-ink/10 bg-paper">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
              <div>
                <h3 className="inline-flex items-center gap-2 text-base font-semibold text-gray-900">
                  <Target className="h-4 w-4 text-sky-600" />
                  已平仓成交明细
                </h3>
                <p className="mt-1 text-xs text-gray-500">
                  按卖出时间倒序排列；每一行是一段 FIFO 买卖配对，所有行的净盈亏合计即上方汇总。
                </p>
              </div>
              <Badge variant="secondary">{currentData.summary.trades} 笔</Badge>
            </div>
            {currentData.trades.length > 0 ? (
              <>
                <div className="hidden grid-cols-[minmax(120px,1.2fr)_90px_110px_110px_100px_100px_90px] gap-3 border-b border-gray-100 px-4 py-2 text-xs text-gray-500 md:grid">
                  <span>标的 / 买入与卖出时间</span>
                  <span>数量</span>
                  <span>买入价</span>
                  <span>卖出价</span>
                  <span>毛盈亏</span>
                  <span>净盈亏 / 费用</span>
                  <span>收益率</span>
                </div>
                {currentData.trades.map((trade) => (
                  <TradeRow key={trade.id} trade={trade} />
                ))}
              </>
            ) : (
              <div className="flex items-center gap-3 px-4 py-8 text-sm text-gray-500">
                <Target className="h-5 w-5 text-gray-300" />
                当前窗口内没有已平仓成交
              </div>
            )}
            {currentData.hasMore && (
              <div className="border-t border-gray-100 px-4 py-4 text-center">
                <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <ArrowRight className="mr-2 h-4 w-4" />
                  )}
                  {loadingMore ? "正在加载" : "加载更多成交"}
                </Button>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
