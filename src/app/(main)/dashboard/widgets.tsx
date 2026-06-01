"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Loader2, TrendingUp, TrendingDown, Minus, Eye, Sparkles } from "lucide-react";

interface StockData {
  temperature: number;
  upCount: number;
  downCount: number;
  flatCount: number;
  timestamp: string;
}

interface WordCloudItem {
  word: string;
  count: number;
}

export default function DashboardWidgets() {
  const [stockData, setStockData] = useState<StockData | null>(null);
  const [wordCloud, setWordCloud] = useState<WordCloudItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Load stock data
    fetch("/api/stock/temperature")
      .then((res) => res.json())
      .then((data) => {
        setStockData(data);
        setLoading(false);
      })
      .catch(() => setLoading(false));

    // Load word cloud
    fetch("/api/wordcloud")
      .then((res) => res.json())
      .then((data) => {
        if (data.words) setWordCloud(data.words);
      })
      .catch(() => {});
  }, []);

  const getTempColor = (temp: number) => {
    if (temp > 65) return "from-red-500 to-orange-500";
    if (temp < 35) return "from-green-500 to-emerald-500";
    return "from-yellow-400 to-orange-400";
  };

  const getTempIcon = (temp: number) => {
    if (temp > 65) return <TrendingUp className="w-5 h-5" />;
    if (temp < 35) return <TrendingDown className="w-5 h-5" />;
    return <Minus className="w-5 h-5" />;
  };

  const getTempLabel = (temp: number) => {
    if (temp > 75) return "极热";
    if (temp > 60) return "偏热";
    if (temp > 50) return "中性";
    if (temp > 40) return "偏冷";
    return "极冷";
  };

  // Get max count for word cloud font scaling
  const maxCount = wordCloud.length > 0 ? Math.max(...wordCloud.map((w) => w.count)) : 1;

  return (
    <>
      {/* Stock Temperature */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">A股温度计</h3>
          {stockData?.timestamp && (
            <span className="text-xs text-gray-400">
              更新于 {new Date(stockData.timestamp).toLocaleTimeString("zh-CN")}
            </span>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-24">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : stockData ? (
          <div className="flex items-center gap-6">
            {/* Temperature Gauge */}
            <div className={`w-20 h-20 rounded-full bg-gradient-to-br ${getTempColor(stockData.temperature)} flex items-center justify-center flex-col shadow-lg`}>
              {getTempIcon(stockData.temperature)}
              <span className="text-white font-bold text-xl">{stockData.temperature.toFixed(0)}°</span>
            </div>

            {/* Stats */}
            <div className="flex-1 grid grid-cols-3 gap-4">
              <div className="text-center">
                <div className="flex items-center justify-center text-red-500 mb-1">
                  <TrendingUp className="w-4 h-4 mr-1" />
                  <span className="text-lg font-semibold">{stockData.upCount.toLocaleString()}</span>
                </div>
                <span className="text-xs text-gray-500">上涨</span>
              </div>
              <div className="text-center">
                <div className="flex items-center justify-center text-green-500 mb-1">
                  <TrendingDown className="w-4 h-4 mr-1" />
                  <span className="text-lg font-semibold">{stockData.downCount.toLocaleString()}</span>
                </div>
                <span className="text-xs text-gray-500">下跌</span>
              </div>
              <div className="text-center">
                <div className="flex items-center justify-center text-gray-400 mb-1">
                  <Minus className="w-4 h-4 mr-1" />
                  <span className="text-lg font-semibold">{stockData.flatCount.toLocaleString()}</span>
                </div>
                <span className="text-xs text-gray-500">平盘</span>
              </div>
            </div>

            {/* Label */}
            <div className="text-center">
              <div className={`text-2xl font-bold bg-gradient-to-r ${getTempColor(stockData.temperature)} bg-clip-text text-transparent`}>
                {getTempLabel(stockData.temperature)}
              </div>
            </div>
          </div>
        ) : (
          <div className="text-center text-gray-400 py-4">暂无数据</div>
        )}
      </Card>

      {/* Word Cloud */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-lg font-semibold text-gray-900">大V高频词汇</h3>
          <Sparkles className="w-5 h-5 text-purple-500" />
        </div>

        {wordCloud.length === 0 ? (
          <div className="flex items-center justify-center h-24">
            <Loader2 className="w-6 h-6 animate-spin text-gray-400" />
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 justify-center">
            {wordCloud.map((item, i) => {
              const scale = 0.8 + (item.count / maxCount) * 0.8; // 0.8 to 1.6
              const colors = [
                "text-blue-600",
                "text-purple-600",
                "text-pink-600",
                "text-indigo-600",
                "text-teal-600",
              ];
              const colorClass = colors[i % colors.length];
              return (
                <span
                  key={item.word}
                  className={`${colorClass} font-medium`}
                  style={{ fontSize: `${scale}rem` }}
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