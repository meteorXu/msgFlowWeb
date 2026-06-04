"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Loader2, TrendingUp, TrendingDown, Minus, Sparkles, ArrowUpRight } from "lucide-react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import stockNamesData from "../../../../stock_names.json";
import { trackAction } from "@/lib/track";
import { sleep, jitterMs } from "@/lib/jitterFetch";

interface StockData {
  temperature: number;
  upCount: number;
  downCount: number;
  flatCount: number;
  timestamp: string;
  limitUp: number;
  limitUpNonST: number;
  limitDown: number;
  limitDownNonST: number;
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

const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 1000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

const BUCKET_LABELS: Record<string, string> = {
  ge10: "≥10%",
  ge9: "9%",
  ge8: "8%",
  ge7: "7%",
  ge6: "6%",
  ge5: "5%",
  ge4: "4%",
  ge3: "3%",
  ge2: "2%",
  ge1: "1%",
  eq0: "0%",
  lt0: "<0%",
  leNeg1: "-1%",
  leNeg2: "-2%",
  leNeg3: "-3%",
  leNeg4: "-4%",
  leNeg5: "-5%",
  leNeg6: "-6%",
  leNeg7: "-7%",
  leNeg8: "-8%",
  leNeg9: "-9%",
  leNeg95: "-10%",
};

const BUCKET_ORDER = [
  "ge10", "ge9", "ge8", "ge7", "ge6", "ge5", "ge4", "ge3", "ge2", "ge1",
  "eq0",
  "lt0", "leNeg1", "leNeg2", "leNeg3", "leNeg4", "leNeg5", "leNeg6", "leNeg7", "leNeg8", "leNeg9", "leNeg95",
];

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

  const getTempColor = (temp: number) => {
    if (temp > 65) return "from-red-500 to-orange-500";
    if (temp < 35) return "from-blue-500 to-indigo-500";
    return "from-yellow-400 to-orange-400";
  };

  const getTempLabel = (temp: number) => {
    if (temp > 75) return "极热";
    if (temp > 60) return "偏热";
    if (temp > 50) return "中性";
    if (temp > 40) return "偏冷";
    return "极冷";
  };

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

  // Drive the entrance animation: re-key the cloud when data first arrives.
  const [cloudKey, setCloudKey] = useState(0);
  useEffect(() => {
    if (wordCloud.length > 0) setCloudKey((k) => k + 1);
  }, [wordCloud]);

  return (
    <>
      {/* Stock Temperature + Bar Chart */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">A股温度计</h3>
          {(stockData as any)?.updatedAt && (
            <span className="text-xs text-gray-400">
              {formatDateTime((stockData as any).updatedAt)}
            </span>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-40">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : stockData ? (
          <div className="flex gap-4">
            {/* Left: Temperature Gauge */}
            <div className="flex flex-col items-center gap-2 w-28 flex-shrink-0">
              <div
                className={`w-20 h-20 rounded-full bg-gradient-to-br ${getTempColor(
                  stockData.temperature
                )} flex items-center justify-center flex-col shadow-lg`}
              >
                <span className="text-white font-bold text-2xl">
                  {stockData.temperature.toFixed(0)}°
                </span>
              </div>
              <div
                className={`text-lg font-bold bg-gradient-to-r ${getTempColor(
                  stockData.temperature
                )} bg-clip-text text-transparent`}
              >
                {getTempLabel(stockData.temperature)}
              </div>
              <div className="text-center text-xs text-gray-500 mt-1">
                <div className="flex gap-3 justify-center">
                  <span className="text-red-500">
                    <TrendingUp className="w-3 h-3 inline mr-0.5" />
                    {stockData.upCount.toLocaleString()}
                  </span>
                  <span className="text-green-500">
                    <TrendingDown className="w-3 h-3 inline mr-0.5" />
                    {stockData.downCount.toLocaleString()}
                  </span>
                  <span className="text-gray-400">
                    <Minus className="w-3 h-3 inline mr-0.5" />
                    {stockData.flatCount.toLocaleString()}
                  </span>
                </div>
              </div>
              <div className="text-center text-xs text-gray-400 space-y-0.5 mt-1">
                <div>涨停 {stockData.limitUpNonST || stockData.limitUp || 0}</div>
                <div>跌停 {stockData.limitDownNonST || stockData.limitDown || 0}</div>
              </div>
            </div>

            {/* Right: Bar Chart */}
            <div className="flex-1 h-44 min-w-0">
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
      <Card className="p-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-gold" />
              <h3 className="text-lg font-semibold text-ink">大V高频词汇</h3>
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
            今日暂无词汇数据
          </div>
        ) : (
          <div key={cloudKey}>
            {/* Top 3 — editorial hero bars */}
            <ol className="space-y-2 mb-5 pb-5 border-b border-rule/15">
              {wordCloud.slice(0, 3).map((item, i) => {
                const ratio = item.count / maxCount;
                return (
                  <li key={item.word}>
                    <Link
                      href="/zhibojian"
                      onClick={() => trackAction("open_word_from_cloud", {
                        word: item.word,
                        count: item.count,
                        rank: i + 1,
                      })}
                      className="group flex items-center gap-3 -mx-2 px-2 py-1.5 rounded transition-colors hover:bg-paper-tint"
                    >
                      <span className="font-mono text-[10px] text-ink-pale tabular-nums w-5">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <span className="font-serif-cn text-lg text-ink group-hover:text-ft-red transition-colors min-w-0 truncate w-20">
                        {item.word}
                      </span>
                      <div className="flex-1 h-[3px] bg-rule/10 relative overflow-hidden min-w-[2rem]">
                        <div
                          className="absolute inset-y-0 left-0 bg-gradient-to-r from-ft-red to-gold origin-left"
                          style={{
                            width: `${ratio * 100}%`,
                            transform: "scaleX(1)",
                            transition: "width 600ms cubic-bezier(0.16, 1, 0.3, 1)",
                          }}
                        />
                      </div>
                      <span className="font-mono text-xs text-ink-soft tabular-nums w-12 text-right">
                        {item.count.toLocaleString()}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-ink-pale group-hover:text-ft-red transition-colors flex-shrink-0" />
                    </Link>
                  </li>
                );
              })}
            </ol>

            {/* 4-20 — tiered pill cloud */}
            {wordCloud.length > 3 && (
              <div>
                <p className="text-[10px] text-ink-mute font-mono uppercase tracking-widest mb-3">
                  其余热门 · {wordCloud.length - 3} terms
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {wordCloud.slice(3).map((item, i) => {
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