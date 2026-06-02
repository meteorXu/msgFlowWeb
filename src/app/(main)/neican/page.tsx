"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronRight, Clock, TrendingUp, TrendingDown, Minus, Loader2 } from "lucide-react";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";

interface BadgeInfo {
  channelId: string;
  channelName: string;
  unreadCount: number;
  lastReadAt: string | null;
  lastMessageAt: string | null;
}

interface Message {
  id: string;
  content: string;
  images: string | null;
  createdAt: string;
  imagesList: { imageKey: string; ocrText: string | null }[];
}

interface ChannelFeed {
  messages: Message[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 2000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

export default function NeicanPage() {
  const router = useRouter();
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [feed, setFeed] = useState<ChannelFeed | null>(null);
  const [loading, setLoading] = useState(false);

  // SWR: dedup'd, paused when tab hidden, revalidates on focus
  const { data: badgesData, mutate: mutateBadges } = useSWR<{ badges: BadgeInfo[] }>(
    "/api/channels/badges",
    swrFetcher,
    { refreshInterval: 10000, revalidateOnFocus: true, dedupingInterval: 2000 }
  );
  const badges = badgesData?.badges || [];

  const { data: stockData } = useSWR<{ temperature: number; upCount: number; downCount: number; flatCount: number }>(
    "/api/stock/temperature",
    swrFetcher,
    { refreshInterval: 10000, revalidateOnFocus: true, dedupingInterval: 5000 }
  );

  // Load channel feed when selected
  const loadFeed = useCallback(async (channelId: string) => {
    setLoading(true);
    try {
      const res = await jitterFetch(
        `/api/channels/feed/${channelId}?page=1&pageSize=50`,
        undefined,
        { min: 0, max: 500 }
      );
      if (res.ok) {
        const data = await res.json();
        setFeed(data);
      }
    } catch (e) {
      console.error("Feed load failed:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  // Mark channel as read
  const markRead = useCallback(async (channelId: string) => {
    try {
      await jitterFetch(
        "/api/channels/read",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ channelId }),
        },
        { min: 0, max: 500 }
      );
      // Optimistic update via SWR
      await mutateBadges(
        (current) => ({
          badges: (current?.badges || []).map((b) =>
            b.channelId === channelId ? { ...b, unreadCount: 0 } : b
          ),
        }),
        { revalidate: false }
      );
    } catch (e) {
      console.error("Mark read failed:", e);
    }
  }, [mutateBadges]);

  // Select channel
  const handleSelectChannel = (channelId: string) => {
    setSelectedChannelId(channelId);
    loadFeed(channelId);
    markRead(channelId);
    const badge = badges.find((b) => b.channelId === channelId);
    trackAction("open_channel", { channelId, channelName: badge?.channelName });
  };

  // Get temperature color
  const getTempColor = (temp: number) => {
    if (temp > 60) return "text-red-500";
    if (temp < 40) return "text-blue-500";
    return "text-yellow-500";
  };

  const getTempIcon = (temp: number) => {
    if (temp > 60) return <TrendingUp className="w-5 h-5" />;
    if (temp < 40) return <TrendingDown className="w-5 h-5" />;
    return <Minus className="w-5 h-5" />;
  };

  const formatTime = (isoString: string | null) => {
    if (!isoString) return "";
    const d = new Date(isoString);
    return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
  };

  const formatDate = (isoString: string | null) => {
    if (!isoString) return "";
    const d = new Date(isoString);
    return d.toLocaleDateString("zh-CN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] bg-gray-50">
      {/* Left Sidebar - Channel List */}
      <div className="w-64 bg-white border-r border-gray-200 overflow-y-auto">
        <div className="p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">内参</h2>
          {stockData && (
            <div className="mt-2 flex items-center gap-2 text-sm">
              <span className={getTempColor(stockData.temperature)}>
                {getTempIcon(stockData.temperature)}
              </span>
              <span className="text-gray-600">
                <span className="font-semibold">{stockData.upCount}</span> 涨{" "}
                <span className="font-semibold">{stockData.downCount}</span> 跌
              </span>
            </div>
          )}
        </div>

        <div className="divide-y divide-gray-100">
          {badges.map((badge) => (
            <button
              key={badge.channelId}
              onClick={() => handleSelectChannel(badge.channelId)}
              className={`w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors ${
                selectedChannelId === badge.channelId ? "bg-blue-50" : ""
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-gray-900 truncate">
                  {badge.channelName}
                </span>
                {badge.unreadCount > 0 && (
                  <Badge variant="destructive" className="ml-2 text-xs">
                    {badge.unreadCount > 99 ? "99+" : badge.unreadCount}
                  </Badge>
                )}
              </div>
              {badge.lastMessageAt && (
                <div className="flex items-center gap-1 mt-1 text-xs text-gray-400">
                  <Clock className="w-3 h-3" />
                  <span>{formatTime(badge.lastMessageAt)}</span>
                </div>
              )}
            </button>
          ))}

          {badges.length === 0 && (
            <div className="p-4 text-center text-sm text-gray-500">
              暂无可用频道
              <Link href="/channels" className="block mt-2 text-blue-600 hover:underline">
                去订阅
              </Link>
            </div>
          )}
        </div>
      </div>

      {/* Right Content - Message Feed */}
      <div className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
          </div>
        ) : selectedChannelId && feed ? (
          <div className="max-w-3xl mx-auto p-6">
            <div className="mb-4 pb-4 border-b border-gray-200">
              <h3 className="text-xl font-semibold text-gray-900">
                {badges.find((b) => b.channelId === selectedChannelId)?.channelName}
              </h3>
              <p className="text-sm text-gray-500 mt-1">
                共 {feed.pagination.total} 条消息
              </p>
            </div>

            <div className="space-y-4">
              {feed.messages.map((msg) => (
                <Card key={msg.id} className="p-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 bg-gray-100 rounded-lg flex items-center justify-center text-lg flex-shrink-0">
                      📢
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-sm text-gray-500">
                          {formatDate(msg.createdAt)}
                        </span>
                      </div>
                      <p className="text-gray-900 whitespace-pre-wrap">{msg.content}</p>
                      {msg.imagesList && msg.imagesList.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {msg.imagesList.map((img) => (
                            <div
                              key={img.imageKey}
                              className="bg-gray-100 rounded px-2 py-1 text-xs text-gray-600"
                            >
                              {img.ocrText || "[图片]"}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            {feed.pagination.hasMore && (
              <Button
                variant="outline"
                className="w-full mt-4"
                onClick={() => {
                  const nextPage = feed.pagination.page + 1;
                  fetch(`/api/channels/feed/${selectedChannelId}?page=${nextPage}&pageSize=50`)
                    .then((res) => res.json())
                    .then((data) => {
                      setFeed({
                        messages: [...feed.messages, ...data.messages],
                        pagination: data.pagination,
                      });
                    });
                }}
              >
                加载更多
              </Button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400">
            <div className="text-center">
              <div className="text-4xl mb-2">📖</div>
              <p className="text-sm">选择左侧频道查看消息</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}