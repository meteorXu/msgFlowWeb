"use client";

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Loader2, TrendingUp, TrendingDown, Minus, Sparkles, Gauge } from "lucide-react";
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
  updatedAt: string | null;
  cached?: boolean;
  stale?: boolean;
  clouds?: Record<WordCloudScope, {
    words: WordCloudItem[];
    updatedAt: string | null;
    cached?: boolean;
    stale?: boolean;
  }>;
}

type WordCloudScope = "market" | "research";

const WORD_CLOUD_SCOPE_LABEL: Record<WordCloudScope, string> = {
  market: "盘面",
  research: "智库",
};

interface TemperatureBand {
  label: string;
  summary: string;
  gradient: string;
  text: string;
}

interface SignalCloudNode extends WordCloudItem {
  rank: number;
  x: number;
  y: number;
  size: number;
  color: string;
  weight: number;
  heat: number;
  share: number;
  tilt: number;
}

interface SignalCloudBox {
  x: number;
  y: number;
  width: number;
  height: number;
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
const MAX_SIGNAL_CLOUD_WORDS = 50;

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

function signalHeatColor(heat: number): string {
  const hue = (1 - heat) * 185;
  const saturation = 84 - (1 - heat) * 10;
  const lightness = 45 + (1 - Math.abs(heat - 0.5) * 2) * 4;
  return `hsl(${hue.toFixed(0)} ${saturation.toFixed(0)}% ${lightness.toFixed(0)}%)`;
}

function signalCloudTilt(rank: number): number {
  return rank % 4 === 1 ? -5 : rank % 4 === 2 ? 4 : rank % 4 === 3 ? -2 : 2;
}

function estimateSignalWordBox(word: string, size: number): { width: number; height: number } {
  const length = Array.from(word).reduce((sum, char) => {
    return sum + (/[\x00-\x7F]/.test(char) ? 0.55 : 1);
  }, 0);
  return {
    width: Math.min(26, Math.max(5.5, (length * size * 0.7) / 4.6)),
    height: Math.min(9.5, Math.max(3.6, (size * 1.18) / 4.6)),
  };
}

function boxesOverlap(a: SignalCloudBox, b: SignalCloudBox, gap: number): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 + gap
    && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + gap;
}

function isInsideSignalCircle(box: SignalCloudBox): boolean {
  const radius = 47;
  const samples = [
    [box.x - box.width / 2, box.y - box.height / 2],
    [box.x + box.width / 2, box.y - box.height / 2],
    [box.x - box.width / 2, box.y + box.height / 2],
    [box.x + box.width / 2, box.y + box.height / 2],
  ];
  return samples.every(([x, y]) => {
    const dx = x - 50;
    const dy = y - 50;
    return dx * dx + dy * dy <= radius * radius;
  });
}

function signalCloudPosition(index: number, word: string, size: number, placed: SignalCloudBox[]): SignalCloudBox {
  const estimated = estimateSignalWordBox(word, size);
  const makeBox = (x: number, y: number): SignalCloudBox => ({ x, y, ...estimated });
  const centerBox = makeBox(50, 50);
  if (index === 0 || (isInsideSignalCircle(centerBox) && placed.every((box) => !boxesOverlap(centerBox, box, 0.8)))) {
    return centerBox;
  }

  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const startAngle = index * goldenAngle;
  for (let step = 1; step <= 520; step++) {
    const radius = Math.min(45, 2.6 + step * 0.36);
    const angle = startAngle + step * goldenAngle;
    const x = 50 + Math.cos(angle) * radius;
    const y = 50 + Math.sin(angle) * radius * 0.92;
    const candidate = makeBox(x, y);
    const gap = index < 12 ? 1.15 : index < 30 ? 0.75 : 0.35;
    if (isInsideSignalCircle(candidate) && placed.every((box) => !boxesOverlap(candidate, box, gap))) {
      return candidate;
    }
  }

  for (let ring = 10; ring <= 45; ring += 2.4) {
    const points = Math.max(10, Math.round(ring * 0.9));
    for (let point = 0; point < points; point++) {
      const angle = startAngle + (point / points) * Math.PI * 2;
      const candidate = makeBox(50 + Math.cos(angle) * ring, 50 + Math.sin(angle) * ring * 0.92);
      if (isInsideSignalCircle(candidate) && placed.every((box) => !boxesOverlap(candidate, box, 0.1))) {
        return candidate;
      }
    }
  }

  return centerBox;
}

function buildSignalCloudNodes(words: WordCloudItem[]): SignalCloudNode[] {
  const selected = words.slice(0, MAX_SIGNAL_CLOUD_WORDS);
  if (selected.length === 0) return [];

  const counts = selected.map((item) => item.count);
  const totalSelectedCount = counts.reduce((sum, count) => sum + count, 0);
  const maxShare = Math.max(...counts.map((count) => count / totalSelectedCount));

  const placed: SignalCloudBox[] = [];

  return selected.map((item, index) => {
    const rank = index + 1;
    const share = totalSelectedCount > 0 ? item.count / totalSelectedCount : 0;
    const shareRatio = maxShare > 0 ? share / maxShare : 0;
    const heat = selected.length === 1 ? 1 : 1 - index / (selected.length - 1);
    const size = 12 + Math.pow(shareRatio, 0.52) * 40;
    const position = signalCloudPosition(index, item.word, size, placed);
    placed.push(position);

    return {
      ...item,
      rank,
      x: position.x,
      y: position.y,
      size,
      color: signalHeatColor(heat),
      weight: rank <= 3 ? 800 : rank <= 12 ? 700 : 600,
      heat,
      share,
      tilt: signalCloudTilt(rank),
    };
  });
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
  const [cloudScope, setCloudScope] = useState<WordCloudScope>("market");
  const marketCloud = cloudRaw?.clouds?.market?.words ?? cloudRaw?.words ?? [];
  const researchCloud = cloudRaw?.clouds?.research?.words ?? [];
  const activeWordCloud = cloudScope === "research" && researchCloud.length > 0 ? researchCloud : marketCloud;
  const wordCloud = activeWordCloud;
  const loading = stockLoading || cloudLoading;
  const cloudUpdatedAt = cloudScope === "research"
    ? cloudRaw?.clouds?.research?.updatedAt
    : cloudRaw?.clouds?.market?.updatedAt ?? cloudRaw?.updatedAt;
  const hasResearchCloud = researchCloud.length > 0;

  const temperatureBand = stockData ? getTemperatureBand(stockData) : null;
  const totalStocks = stockData
    ? stockData.upCount + stockData.downCount + stockData.flatCount
    : 0;
  const upRatio = stockData && totalStocks > 0
    ? Math.round((stockData.upCount / totalStocks) * 100)
    : 0;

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

  const totalCount = wordCloud.reduce((sum, w) => sum + w.count, 0);
  const signalCloudNodes = useMemo(() => buildSignalCloudNodes(wordCloud), [wordCloud]);

  useEffect(() => {
    if (!hasResearchCloud || marketCloud.length === 0) return;
    const timer = window.setInterval(() => {
      setCloudScope((scope) => scope === "market" ? "research" : "market");
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [hasResearchCloud, marketCloud.length]);

  // Drive the entrance animation: re-key the cloud when data first arrives or the scope rotates.
  const [cloudKey, setCloudKey] = useState(0);
  useEffect(() => {
    if (wordCloud.length > 0) setCloudKey((k) => k + 1);
  }, [cloudScope, wordCloud]);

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
                    <div className="mt-3 grid gap-1 text-xs">
                      <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-gray-500">
                          <TrendingUp className="h-3.5 w-3.5 text-red-500" />
                          上涨
                        </span>
                        <span className="min-w-0 truncate text-right font-semibold tabular-nums text-red-500">
                          {stockData.upCount.toLocaleString()}
                        </span>
                      </div>
                      <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-gray-500">
                          <TrendingDown className="h-3.5 w-3.5 text-green-500" />
                          下跌
                        </span>
                        <span className="min-w-0 truncate text-right font-semibold tabular-nums text-green-500">
                          {stockData.downCount.toLocaleString()}
                        </span>
                      </div>
                      <div className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-gray-500">
                          <Minus className="h-3.5 w-3.5 text-gray-400" />
                          平盘
                        </span>
                        <span className="min-w-0 truncate text-right font-semibold tabular-nums text-gray-400">
                          {stockData.flatCount.toLocaleString()}
                        </span>
                      </div>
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

              <div className="grid gap-2 sm:grid-cols-2">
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
                  <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-1 text-lg font-semibold tabular-nums">
                    <span className="min-w-0 truncate text-red-500">{(stockData.strongUpCount ?? 0).toLocaleString()}</span>
                    <span className="text-sm text-gray-300">/</span>
                    <span className="min-w-0 truncate text-green-500">{(stockData.strongDownCount ?? 0).toLocaleString()}</span>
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
                  <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-1 text-lg font-semibold tabular-nums">
                    <span className="min-w-0 truncate text-red-500">{formatMetric(stockData.sealRate, "%")}</span>
                    <span className="text-sm text-gray-300">/</span>
                    <span className="min-w-0 truncate text-green-500">{formatMetric(stockData.failRate, "%")}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-gray-400">封板 / 炸板</div>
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

      {/* Word Cloud — circular heat map */}
      <Card className="flex h-full min-h-[430px] flex-col overflow-hidden p-6">
        <div className="flex items-start justify-between mb-5">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-gold" />
              <h3 className="text-lg font-semibold text-ink">盘面高频信号</h3>
            </div>
            <p className="text-[11px] text-ink-mute font-mono uppercase tracking-widest">
              {WORD_CLOUD_SCOPE_LABEL[cloudScope]} · Today · Top {signalCloudNodes.length || MAX_SIGNAL_CLOUD_WORDS}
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
                {WORD_CLOUD_SCOPE_LABEL[cloudScope]} mentions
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
          <div key={cloudKey} className="signal-cloud-stage flex min-h-0 flex-1 flex-col">
            <div className={`signal-cloud-2d relative mx-auto aspect-square w-full max-w-[460px] overflow-hidden ${cloudScope === "research" ? "signal-cloud-2d-research" : ""}`}>
              <div className="signal-cloud-field" />
              {signalCloudNodes.map((item) => (
                <Link
                  key={`${cloudScope}-${item.word}`}
                  href="/zhibojian"
                  onClick={() => trackAction("open_word_from_cloud", {
                    word: item.word,
                    count: item.count,
                    rank: item.rank,
                    display: "circle_heat_cloud",
                    scope: cloudScope,
                  })}
                  className={`signal-cloud-word ${item.rank === 1 ? "signal-cloud-word-hot" : ""}`}
                  style={{
                    "--x": `${item.x}%`,
                    "--y": `${item.y}%`,
                    "--size": `${item.size}px`,
                    "--color": item.color,
                    "--weight": item.weight,
                    "--delay": `${item.rank * 24}ms`,
                    "--heat": item.heat,
                    "--share": item.share,
                    "--tilt": `${item.tilt}deg`,
                  } as CSSProperties}
                  title={`${WORD_CLOUD_SCOPE_LABEL[cloudScope]} · ${item.word}: ${item.count} 次提及，占 Top ${signalCloudNodes.length} ${(item.share * 100).toFixed(1)}%`}
                >
                  {item.word}
                </Link>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-center gap-2 text-[10px] font-mono uppercase tracking-widest text-ink-mute">
              <span className={cloudScope === "market" ? "text-ink" : ""}>盘面</span>
              <span className="h-1 w-8 rounded-full bg-rule/10">
                <span className={`block h-full w-1/2 rounded-full bg-ft-red transition-transform duration-700 ${cloudScope === "research" ? "translate-x-full" : ""}`} />
              </span>
              <span className={cloudScope === "research" ? "text-ink" : ""}>智库</span>
              <span className="mx-1 text-ink-pale">/</span>
              <span>High</span>
              <span className="h-1.5 w-28 rounded-full bg-[linear-gradient(90deg,#dc2626,#f97316,#facc15,#22c55e,#06b6d4)]" />
              <span>Low</span>
            </div>
          </div>
        )}
      </Card>
    </>
  );
}
