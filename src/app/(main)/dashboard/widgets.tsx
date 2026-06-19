"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Loader2, TrendingUp, TrendingDown, Minus, Sparkles, Flame, Gauge } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import { trackAction } from "@/lib/track";
import { sleep, jitterMs } from "@/lib/jitterFetch";

interface StockData {
  temperature: number;
  changePercent?: number;
  upCount: number;
  downCount: number;
  flatCount: number;
  timestamp: string;
  limitUp: number;
  limitUpNonST: number;
  limitDown: number;
  limitDownNonST: number;
  marketMedian?: number | null;
  averageChangePercent?: number | null;
  strongUpCount?: number;
  strongDownCount?: number;
  shortTermScore?: number;
  touchedLimitUp?: number;
  failedLimitUp?: number;
  sealRate?: number | null;
  failRate?: number | null;
  previousLimitUp?: {
    count: number;
    available: boolean;
    averageChangePercent: number | null;
    redCount: number;
    greenCount: number;
    limitUpAgain: number;
  } | null;
  buckets: Record<string, number>;
  updatedAt?: string;
}

interface WordCloudItem {
  word: string;
  count: number;
}

interface WordCloudResponse {
  words: WordCloudItem[];
  updatedAt: string;
  cached?: boolean;
  stale?: boolean;
}

interface TemperatureBand {
  label: string;
  summary: string;
  gradient: string;
  text: string;
}

const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 1000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

// 财经风格：红涨绿跌（中国A股习惯）
const UP_COLOR = "#ef4444";
const DOWN_COLOR = "#22c55e";
const FLAT_COLOR = "#9ca3af";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function getBarColor(label: string): string {
  if (label.startsWith("-") || label === "≤-20%") return DOWN_COLOR;
  if (label === "0%") return FLAT_COLOR;
  return UP_COLOR;
}

function getTemperatureBand(data: StockData): TemperatureBand {
  const temp = data.temperature;
  if (temp >= 82) {
    return {
      label: "沸腾",
      summary: "多数个股上涨且中位数强，市场赚钱效应处在高位区",
      gradient: "from-rose-600 to-red-500",
      text: "text-rose-600",
    };
  }
  if (temp >= 72) {
    return {
      label: "过热",
      summary: "全市场赚钱效应偏热，留意高低切和盘中分化",
      gradient: "from-red-500 to-orange-500",
      text: "text-red-500",
    };
  }
  if (temp >= 60) {
    return {
      label: "发烫",
      summary: "上涨宽度和个股中位数同步改善，题材扩散偏强",
      gradient: "from-orange-500 to-amber-400",
      text: "text-orange-500",
    };
  }
  if (temp >= 52) {
    return {
      label: "偏暖",
      summary: "个股赚钱效应略占优，但仍需观察扩散持续性",
      gradient: "from-amber-400 to-yellow-300",
      text: "text-amber-600",
    };
  }
  if (temp >= 45) {
    return {
      label: "适中",
      summary: "涨跌宽度和个股中位数处于均衡区间",
      gradient: "from-slate-400 to-amber-300",
      text: "text-slate-600",
    };
  }
  if (temp >= 38) {
    return {
      label: "较冷",
      summary: "跌多涨少或中位数偏弱，全市场赚钱效应降温",
      gradient: "from-sky-400 to-blue-500",
      text: "text-sky-600",
    };
  }
  if (temp >= 28) {
    return {
      label: "寒冷",
      summary: "多数个股承压，防守和风控优先",
      gradient: "from-blue-500 to-indigo-500",
      text: "text-blue-600",
    };
  }
  return {
    label: "冰点",
    summary: "接近情绪冰点，亏钱效应占优且风险偏好很低",
    gradient: "from-indigo-600 to-slate-700",
    text: "text-indigo-600",
  };
}

function formatMetric(value: number | null | undefined, suffix = ""): string {
  return typeof value === "number" && Number.isFinite(value) ? `${value}${suffix}` : "-";
}

function formatSignedMetric(value: number | null | undefined, suffix = "%"): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  return `${value > 0 ? "+" : ""}${value}${suffix}`;
}

function metricTone(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return "text-gray-500";
  return value > 0 ? "text-red-500" : "text-green-500";
}

function metricBgTone(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value) || value === 0) return "bg-gray-50 border-gray-200";
  return value > 0 ? "bg-red-50 border-red-100" : "bg-green-50 border-green-100";
}

function signalHeatLabel(ratio: number): string {
  if (ratio >= 0.78) return "爆发";
  if (ratio >= 0.52) return "升温";
  if (ratio >= 0.28) return "活跃";
  return "跟踪";
}

export default function DashboardWidgets() {
  // SWR with 60s polling — matches the server-side wordcloud cache TTL so
  // each new request has a chance of hitting fresh data, and the stock
  // temperature chart keeps ticking as the market moves.
  const { data: stockRaw, isLoading: stockLoading } = useSWR<StockData>(
    "/api/stock/temperature",
    swrFetcher,
    {
      refreshInterval: 60_000,
      revalidateOnFocus: true,
      dedupingInterval: 5_000,
    }
  );

  const { data: cloudRaw, isLoading: cloudLoading } = useSWR<WordCloudResponse>(
    "/api/wordcloud",
    swrFetcher,
    {
      refreshInterval: 60_000,
      revalidateOnFocus: true,
      dedupingInterval: 5_000,
    }
  );

  const stockData = stockRaw ?? null;
  const wordCloud = cloudRaw?.words ?? [];
  const loading = stockLoading || cloudLoading;
  const cloudUpdatedAt = cloudRaw?.updatedAt;

  const temperatureBand = stockData ? getTemperatureBand(stockData) : null;
  const totalStocks = stockData
    ? stockData.upCount + stockData.downCount + stockData.flatCount
    : 0;
  const upRatio = stockData && totalStocks > 0
    ? Math.round((stockData.upCount / totalStocks) * 100)
    : 0;
  const previousLimitUpLabel = stockData?.previousLimitUp?.available
    ? `${formatMetric(stockData.previousLimitUp.averageChangePercent, "%")} / 红盘 ${stockData.previousLimitUp.redCount}`
    : null;

  // Build independent chart data from buckets (X-axis labels hidden — Tooltip shows range+count on hover)
  const chartData = stockData?.buckets
    ? [
        { id: "ge20", range: "20%~∞", count: stockData.buckets.ge20 || 0 },
        { id: "15-20", range: "15%~20%", count: (stockData.buckets.ge15 || 0) - (stockData.buckets.ge20 || 0) },
        { id: "10-15", range: "10%~15%", count: (stockData.buckets.ge10 || 0) - (stockData.buckets.ge15 || 0) },
        { id: "5-10", range: "5%~10%", count: (stockData.buckets.ge5 || 0) - (stockData.buckets.ge10 || 0) },
        { id: "0-5", range: "0%~5%", count: (stockData.buckets.gt0 || 0) - (stockData.buckets.ge5 || 0) },
        { id: "eq0", range: "0%", count: stockData.buckets.eq0 || 0 },
        { id: "-5-0", range: "-5%~0%", count: (stockData.buckets.lt0 || 0) - (stockData.buckets.leNeg5 || 0) },
        { id: "-10--5", range: "-10%~-5%", count: (stockData.buckets.leNeg5 || 0) - (stockData.buckets.leNeg10 || 0) },
        { id: "-15--10", range: "-15%~-10%", count: (stockData.buckets.leNeg10 || 0) - (stockData.buckets.leNeg15 || 0) },
        { id: "-20--15", range: "-20%~-15%", count: (stockData.buckets.leNeg15 || 0) - (stockData.buckets.leNeg20 || 0) },
        { id: "le-20", range: "≤-20%", count: stockData.buckets.leNeg20 || 0 },
      ].filter((d) => d.count > 0)
    : []

  const maxCount = wordCloud.length > 0 ? Math.max(...wordCloud.map((w) => w.count)) : 1;
  const totalCount = wordCloud.reduce((sum, w) => sum + w.count, 0);
  const signalRows = wordCloud.slice(0, 8).map((item, index) => {
    const ratio = item.count / maxCount;
    return {
      ...item,
      rank: index + 1,
      ratio,
      share: totalCount > 0 ? Math.round((item.count / totalCount) * 100) : 0,
      heat: signalHeatLabel(ratio),
    };
  });

  // Drive the entrance animation: re-key the cloud when data first arrives.
  const [cloudKey, setCloudKey] = useState(0);
  useEffect(() => {
    if (wordCloud.length > 0) setCloudKey((k) => k + 1);
  }, [wordCloud]);

  return (
    <>
      {/* Stock Temperature + Bar Chart */}
      <Card className="flex h-full min-h-[430px] flex-col p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">A股温度计</h3>
            {temperatureBand && (
              <p className="mt-1 text-xs text-gray-500">
                {temperatureBand.summary}
                {typeof stockData?.changePercent === "number" && (
                  <span className="ml-1 font-mono">
                    宽度 {stockData.changePercent > 0 ? "+" : ""}{stockData.changePercent.toFixed(1)}%
                  </span>
                )}
              </p>
            )}
          </div>
          {stockData?.updatedAt && (
            <span className="text-xs text-gray-400">
              {formatDateTime(stockData.updatedAt)}
            </span>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-40">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : stockData && temperatureBand ? (
          <div className="flex flex-1 flex-col gap-5">
            <div className="grid gap-4 xl:grid-cols-[210px_minmax(0,1fr)]">
              <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
                <div className="flex items-center gap-3">
                  <div
                    className={`flex h-24 w-24 shrink-0 flex-col items-center justify-center rounded-full bg-gradient-to-br ${temperatureBand.gradient} shadow-lg`}
                  >
                    <span className="text-3xl font-bold leading-none text-white">
                      {stockData.temperature.toFixed(0)}°
                    </span>
                    <span className="mt-1 text-[10px] font-medium uppercase tracking-[0.18em] text-white/80">
                      temp
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className={`text-2xl font-bold ${temperatureBand.text}`}>
                      {temperatureBand.label}
                    </div>
                    <div className="mt-1 text-xs text-gray-500">上涨占比 {upRatio}%</div>
                    <div className="mt-3 flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 text-red-500 tabular-nums">
                        <TrendingUp className="h-3.5 w-3.5" />
                        {stockData.upCount.toLocaleString()}
                      </span>
                      <span className="text-gray-300">/</span>
                      <span className="inline-flex items-center gap-1 text-green-500 tabular-nums">
                        <TrendingDown className="h-3.5 w-3.5" />
                        {stockData.downCount.toLocaleString()}
                      </span>
                      <span className="inline-flex items-center gap-1 text-gray-400 tabular-nums">
                        <Minus className="h-3.5 w-3.5" />
                        {stockData.flatCount.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 overflow-hidden rounded-full bg-gray-100">
                  <div className="flex h-2">
                    <div className="bg-red-500" style={{ width: `${upRatio}%` }} />
                    <div
                      className="bg-gray-300"
                      style={{
                        width: `${totalStocks > 0 ? Math.round((stockData.flatCount / totalStocks) * 100) : 0}%`,
                      }}
                    />
                    <div className="flex-1 bg-green-500" />
                  </div>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                <div className={`rounded-lg border p-3 ${metricBgTone(stockData.marketMedian)}`}>
                  <div className="text-[11px] font-medium text-gray-500">市场中位数</div>
                  <div className={`mt-1 text-xl font-semibold tabular-nums ${metricTone(stockData.marketMedian)}`}>
                    {formatSignedMetric(stockData.marketMedian)}
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">个股真实体感</div>
                </div>
                <div className={`rounded-lg border p-3 ${metricBgTone(stockData.averageChangePercent)}`}>
                  <div className="text-[11px] font-medium text-gray-500">平均涨跌幅</div>
                  <div className={`mt-1 text-xl font-semibold tabular-nums ${metricTone(stockData.averageChangePercent)}`}>
                    {formatSignedMetric(stockData.averageChangePercent)}
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">全样本均值</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-[11px] font-medium text-gray-500">强弱对抗</div>
                  <div className="mt-1 flex items-baseline gap-1 text-xl font-semibold tabular-nums">
                    <span className="text-red-500">{stockData.strongUpCount ?? 0}</span>
                    <span className="text-sm text-gray-300">/</span>
                    <span className="text-green-500">{stockData.strongDownCount ?? 0}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">强涨 / 强跌</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="flex items-center gap-1 text-[11px] font-medium text-gray-500">
                    <Gauge className="h-3 w-3" />
                    短线情绪
                  </div>
                  <div className="mt-1 text-xl font-semibold tabular-nums text-gray-900">
                    {formatMetric(stockData.shortTermScore, "")}
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-200">
                    <div
                      className="h-full rounded-full bg-amber-500"
                      style={{ width: `${Math.max(0, Math.min(100, stockData.shortTermScore ?? 0))}%` }}
                    />
                  </div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-[11px] font-medium text-gray-500">打板反馈</div>
                  <div className="mt-1 flex items-baseline gap-1 text-xl font-semibold tabular-nums">
                    <span className="text-red-500">{formatMetric(stockData.sealRate, "%")}</span>
                    <span className="text-sm text-gray-300">/</span>
                    <span className="text-green-500">{formatMetric(stockData.failRate, "%")}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">封板 / 炸板</div>
                </div>
                <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <div className="text-[11px] font-medium text-gray-500">昨涨停反馈</div>
                  <div className="mt-1 text-sm font-semibold tabular-nums text-gray-900">
                    {previousLimitUpLabel ?? "-"}
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">平均 / 红盘数</div>
                </div>
              </div>
            </div>

            <div className="h-40 min-w-0 flex-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 2, right: 2, left: -20, bottom: 0 }}>
                  <XAxis dataKey="id" hide />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#9ca3af" }}
                    axisLine={false}
                    tickLine={false}
                    width={35}
                  />
                  <Tooltip
                    contentStyle={{
                      fontSize: 12,
                      borderRadius: 6,
                      border: "1px solid #e5e7eb",
                      padding: "4px 8px",
                    }}
                    labelFormatter={() => ""}
                    formatter={() => ""}
                    content={(props) => {
                      const p = props?.payload?.[0]?.payload;
                      return props && p ? (
                        <div style={{ fontSize: 12, background: "white", border: "1px solid #e5e7eb", borderRadius: 6, padding: "4px 8px" }}>
                          {`${p.range}: ${p.count} 只`}
                        </div>
                      ) : null;
                    }}
                  />
                  <Bar dataKey="count" radius={[2, 2, 0, 0]}>
                    {chartData.map((entry, i) => (
                      <Cell key={i} fill={getBarColor(entry.range)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="text-center text-gray-400 py-8">暂无数据</div>
        )}
      </Card>

      {/* Word Cloud — editorial top-N + tiered pill cloud */}
      <Card className="flex h-full min-h-[430px] flex-col p-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-gold" />
              <h3 className="text-lg font-semibold text-ink">盘面高频信号</h3>
            </div>
            <p className="text-[11px] text-ink-mute font-mono uppercase tracking-widest">
              Today · Top {wordCloud.length || 20}
              {cloudUpdatedAt && (
                <span className="ml-2 normal-case tracking-normal">
                  · {formatDateTime(cloudUpdatedAt)}
                </span>
              )}
            </p>
          </div>
          {wordCloud.length > 0 && (
            <div className="text-right">
              <div className="font-mono text-2xl text-ink tabular-nums leading-none">
                {totalCount.toLocaleString()}
              </div>
              <div className="text-[10px] text-ink-mute font-mono uppercase tracking-widest mt-1">
                mentions
              </div>
            </div>
          )}
        </div>

        {cloudLoading && wordCloud.length === 0 ? (
          <div className="flex items-center justify-center h-44">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : wordCloud.length === 0 ? (
          <div className="flex items-center justify-center h-44 text-sm text-gray-400">
            今日暂无高频信号
          </div>
        ) : (
          <div key={cloudKey}>
            <ol className="space-y-2 mb-5 pb-5 border-b border-rule/15">
              {signalRows.slice(0, 5).map((item) => {
                return (
                  <li key={item.word}>
                    <Link
                      href="/zhibojian"
                      onClick={() => trackAction("open_word_from_cloud", {
                        word: item.word,
                        count: item.count,
                        rank: item.rank,
                      })}
                      className="group grid grid-cols-[2rem_minmax(4rem,7rem)_minmax(0,1fr)_3.5rem_3rem] items-center gap-2 -mx-2 rounded px-2 py-1.5 transition-colors hover:bg-paper-tint"
                    >
                      <span className="font-mono text-[10px] text-ink-pale tabular-nums w-5">
                        {String(item.rank).padStart(2, "0")}
                      </span>
                      <span className="min-w-0 truncate font-serif-cn text-lg text-ink transition-colors group-hover:text-ft-red">
                        {item.word}
                      </span>
                      <div className="relative h-2 min-w-[2rem] overflow-hidden rounded-full bg-rule/10">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-ft-red to-gold"
                          style={{
                            width: `${item.ratio * 100}%`,
                            transition: "width 600ms cubic-bezier(0.16, 1, 0.3, 1)",
                          }}
                        />
                      </div>
                      <span className="font-mono text-xs text-ink-soft tabular-nums text-right">
                        {item.count.toLocaleString()}
                      </span>
                      <span className="inline-flex items-center justify-end gap-1 text-[10px] font-medium text-amber-700">
                        {item.rank <= 3 && <Flame className="h-3 w-3" />}
                        {item.heat}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>

            {wordCloud.length > 5 && (
              <div>
                <p className="text-[10px] text-ink-mute font-mono uppercase tracking-widest mb-3">
                  热点梯队 · {wordCloud.length - 5} terms
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {wordCloud.slice(5).map((item, i) => {
                    const ratio = item.count / maxCount;
                    const tier =
                      ratio > 0.5 ? "hot" : ratio > 0.25 ? "warm" : "cool";
                    const tierStyle = {
                      hot: "bg-up/[0.06] text-up ring-1 ring-up/20 hover:bg-up/[0.12] hover:ring-up/40",
                      warm: "bg-gold/[0.08] text-amber-700 ring-1 ring-gold/30 hover:bg-gold/[0.16] hover:ring-gold/50",
                      cool: "bg-paper-tint text-ink-soft ring-1 ring-rule/10 hover:bg-rule/[0.06] hover:ring-rule/20",
                    }[tier];
                    return (
                      <Link
                        key={item.word}
                        href="/zhibojian"
                        onClick={() => trackAction("open_word_from_cloud", {
                          word: item.word,
                          count: item.count,
                          tier,
                        })}
                        className={`group inline-flex items-baseline gap-1.5 rounded-full px-2.5 py-1 text-sm transition-all hover:scale-[1.04] hover:shadow-sm ${tierStyle} animate-in fade-in slide-in-from-bottom-2 duration-500 fill-mode-backwards`}
                        style={{ animationDelay: `${i * 35}ms` }}
                        title={`${item.count} 次提及`}
                      >
                        <span className="font-serif-cn font-medium">{item.word}</span>
                        <span className="font-mono text-[10px] opacity-60 tabular-nums">
                          {item.count}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </>
  );
}
