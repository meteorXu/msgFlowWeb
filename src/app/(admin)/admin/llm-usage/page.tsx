"use client";

import { useState, useEffect } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ArrowLeft, Bot, MessageSquare, Zap, DollarSign } from "lucide-react";
import { useRouter } from "next/navigation";

interface LLMStats {
  overall: {
    callCount: number;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    fileCallCount?: number;
  };
  byChannel: {
    channelId: string | null;
    channelName: string;
    callCount: number;
    inputTokens: number;
    outputTokens: number;
    cost: number;
    models: string[];
  }[];
}

export default function AdminLLMUsagePage() {
  const router = useRouter();
  const [stats, setStats] = useState<LLMStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchStats();
  }, []);

  async function fetchStats() {
    try {
      const res = await fetch("/api/admin/llm-usage");
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch (error) {
      console.error("获取LLM使用情况失败:", error);
    } finally {
      setLoading(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
          <p className="text-gray-500">加载中...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-8">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="sm" onClick={() => router.back()}>
          <ArrowLeft className="w-4 h-4 mr-1" />
          返回
        </Button>
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 bg-purple-100 rounded-xl flex items-center justify-center">
            <Bot className="w-6 h-6 text-purple-600" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-gray-900">LLM 使用统计</h1>
            <p className="text-sm text-gray-500">Token 消耗和 API 调用情况</p>
            {(stats?.overall.fileCallCount ?? 0) > 0 && (
              <p className="text-xs text-green-600 mt-1">
                注：显示的是 OCR 文件计数（{(stats?.overall.fileCallCount ?? 0).toLocaleString()} 次），数据库 LLMUsage 表记录为 {(stats?.overall.callCount ?? 0).toLocaleString()} 次
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Overall Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center">
              <MessageSquare className="w-5 h-5 text-blue-600" />
            </div>
            <span className="text-sm text-gray-500">调用次数</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">
            {stats?.overall.fileCallCount
              ? stats.overall.fileCallCount.toLocaleString()
              : stats?.overall.callCount.toLocaleString() || 0}
          </p>
          {stats?.overall.fileCallCount && stats.overall.fileCallCount > 0 && (
            <p className="text-xs text-gray-400 mt-1">OCR 调用（今日文件计数）</p>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
              <Zap className="w-5 h-5 text-emerald-600" />
            </div>
            <span className="text-sm text-gray-500">输入 Tokens</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">
            {stats?.overall.inputTokens.toLocaleString() || 0}
          </p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center">
              <Zap className="w-5 h-5 text-purple-600" />
            </div>
            <span className="text-sm text-gray-500">输出 Tokens</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">
            {stats?.overall.outputTokens.toLocaleString() || 0}
          </p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 bg-amber-100 rounded-lg flex items-center justify-center">
              <DollarSign className="w-5 h-5 text-amber-600" />
            </div>
            <span className="text-sm text-gray-500">总成本</span>
          </div>
          <p className="text-2xl font-semibold text-gray-900">
            ${stats?.overall.cost.toFixed(4) || "0.0000"}
          </p>
        </Card>
      </div>

      {/* By Channel */}
      <Card className="p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-semibold text-gray-900">分频道统计</h2>
        </div>

        {stats?.overall.fileCallCount && stats.overall.fileCallCount > 0 && (
          <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-700">
            注意：OCR 调用统计基于文件计数（{stats.overall.fileCallCount} 次），无法按频道拆分。
            数据库 LLMUsage 表记录为 {stats.overall.callCount} 次。
          </div>
        )}

        {stats?.byChannel && stats.byChannel.length > 0 ? (
          <div className="space-y-4">
            {stats.byChannel.map((channel) => (
              <div
                key={channel.channelId || "none"}
                className="flex items-center justify-between p-4 bg-gray-50 rounded-lg"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-gray-200 rounded-lg flex items-center justify-center text-lg">
                    📢
                  </div>
                  <div>
                    <p className="font-medium text-gray-900">{channel.channelName}</p>
                    <div className="flex gap-2 mt-1">
                      {channel.models.map((model) => (
                        <Badge key={model} variant="secondary" className="text-xs">
                          {model}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-6 text-sm">
                  <div className="text-center">
                    <p className="text-gray-500">调用次数</p>
                    <p className="font-semibold text-gray-900">{channel.callCount.toLocaleString()}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-gray-500">输入 Tokens</p>
                    <p className="font-semibold text-gray-900">{channel.inputTokens.toLocaleString()}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-gray-500">输出 Tokens</p>
                    <p className="font-semibold text-gray-900">{channel.outputTokens.toLocaleString()}</p>
                  </div>
                  <div className="text-center">
                    <p className="text-gray-500">成本</p>
                    <p className="font-semibold text-amber-600">${channel.cost.toFixed(4)}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="text-center py-12">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Bot className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-base font-medium text-gray-900 mb-1">暂无数据</h3>
            <p className="text-sm text-gray-500">当前没有 LLM 调用记录</p>
          </div>
        )}
      </Card>
    </div>
  );
}