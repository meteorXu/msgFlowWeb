"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Loader2, TrendingUp, TrendingDown, Minus, Sparkles } from "lucide-react";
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
}

interface WordCloudItem {
  word: string;
  count: number;
}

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

const WORD_CLOUD_COLORS = [
  "text-blue-600",
  "text-purple-600",
  "text-pink-600",
  "text-cyan-600",
  "text-teal-600",
  "text-amber-600",
  "text-indigo-600",
  "text-rose-600",
];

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
  const [stockData, setStockData] = useState<StockData | null>(null);
  const [wordCloud, setWordCloud] = useState<WordCloudItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/stock/temperature")
      .then((res) => res.json())
      .then((data) => {
        setStockData(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));

    fetch("/api/wordcloud")
      .then((res) => res.json())
      .then((data) => {
        if (data.words) setWordCloud(data.words);
      })
      .catch(() => {});
  }, []);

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

  // Build independent chart data from buckets (simplified intervals)
  const chartData = stockData?.buckets
    ? [
        { label: "≥20%", range: "20%~∞", count: stockData.buckets.ge20 || 0 },
        { label: "15%~20%", range: "15%~20%", count: (stockData.buckets.ge15 || 0) - (stockData.buckets.ge20 || 0) },
        { label: "10%~15%", range: "10%~15%", count: (stockData.buckets.ge10 || 0) - (stockData.buckets.ge15 || 0) },
        { label: "5%~10%", range: "5%~10%", count: (stockData.buckets.ge5 || 0) - (stockData.buckets.ge10 || 0) },
        { label: "0%~5%", range: "0%~5%", count: (stockData.buckets.gt0 || 0) - (stockData.buckets.ge5 || 0) },
        { label: "0%", range: "0%", count: stockData.buckets.eq0 || 0 },
        { label: "-5%~0%", range: "-5%~0%", count: (stockData.buckets.lt0 || 0) - (stockData.buckets.leNeg5 || 0) },
        { label: "-10%~-5%", range: "-10%~-5%", count: (stockData.buckets.leNeg5 || 0) - (stockData.buckets.leNeg10 || 0) },
        { label: "-15%~-10%", range: "-15%~-10%", count: (stockData.buckets.leNeg10 || 0) - (stockData.buckets.leNeg15 || 0) },
        { label: "-20%~-15%", range: "-20%~-15%", count: (stockData.buckets.leNeg15 || 0) - (stockData.buckets.leNeg20 || 0) },
        { label: "≤-20%", range: "≤-20%", count: stockData.buckets.leNeg20 || 0 },
      ].filter((d) => d.count > 0)
    : []

  const maxCount = wordCloud.length > 0 ? Math.max(...wordCloud.map((w) => w.count)) : 1;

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
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: "#6b7280" }}
                    interval={0}
                    axisLine={false}
                    tickLine={false}
                  />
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
                      <Cell key={i} fill={getBarColor(entry.label)} />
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

      {/* Word Cloud */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">大V高频词汇</h3>
          <Sparkles className="w-5 h-5 text-purple-500" />
        </div>

        {wordCloud.length === 0 ? (
          <div className="flex items-center justify-center h-44">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 justify-center items-center min-h-[13rem]">
            {wordCloud.map((item, i) => {
              const ratio = item.count / maxCount;
              // Spiral layout simulation: words placed in a spiral pattern
              const fontSize = 12 + Math.round(ratio * 28);
              const colorClass = WORD_CLOUD_COLORS[i % WORD_CLOUD_COLORS.length];
              return (
                <span
                  key={item.word}
                  className={`${colorClass} font-bold`}
                  style={{
                    fontSize: `${fontSize}px`,
                    opacity: 0.65 + ratio * 0.35,
                    transform: `rotate(${(i % 11) - 5}deg)`,
                    display: "inline-block",
                  }}
                >
                  {item.word}
                </span>
              );
            })}
          </div>
        )}
      </Card>
    </>
  );
}