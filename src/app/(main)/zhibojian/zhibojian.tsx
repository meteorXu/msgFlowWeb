"use client";

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Clock, Loader2, Menu, X } from "lucide-react";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";

interface BadgeInfo {
  channelId: string;
  channelName: string;
  hasUnread: boolean;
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
  lastReadAt: string | null;
  pagination: {
    page: number;
    pageSize: number;
    total: number | null;
    totalPages: number | null;
    hasMore: boolean;
  };
}

const PAGE_SIZE = 50;

// SWR fetcher with jitter to spread load across 100+ concurrent users
const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 2000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

export default function ZhijianPage() {
  const searchParams = useSearchParams();
  const requestedChannelId = searchParams.get("channelId");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [feed, setFeed] = useState<ChannelFeed | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [readSnapshot, setReadSnapshot] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // SWR polling: 10s interval, dedup'd, paused when tab hidden, revalidates on focus
  const { data: badgesData, mutate: mutateBadges } = useSWR<{ badges: BadgeInfo[] }>(
    "/api/channels/badges",
    swrFetcher,
    { refreshInterval: 10000, revalidateOnFocus: true, dedupingInterval: 2000 }
  );
  const badges = badgesData?.badges || [];

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const shouldScrollToBottomRef = useRef(false);

  const loadFeed = useCallback(async (channelId: string) => {
    setLoading(true);
    try {
      const res = await jitterFetch(
        `/api/channels/feed/${channelId}?page=1&pageSize=${PAGE_SIZE}`,
        undefined,
        { min: 0, max: 500 }
      );
      if (res.ok) {
        const data = (await res.json()) as ChannelFeed;
        setFeed(data);
        shouldScrollToBottomRef.current = true;
      }
    } catch (e) {
      console.error("Feed load failed:", e);
    } finally {
      setLoading(false);
    }
  }, []);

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
            b.channelId === channelId
              ? { ...b, hasUnread: false, lastReadAt: new Date().toISOString() }
              : b
          ),
        }),
        { revalidate: false }
      );
    } catch (e) {
      console.error("Mark read failed:", e);
    }
  }, [mutateBadges]);

  // If the URL contains ?channelId=... and the badges have loaded,
  // auto-select that channel once.
  const autoSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedChannelId) return;
    if (autoSelectedRef.current === requestedChannelId) return;
    if (badges.length === 0) return;
    const exists = badges.some((b) => b.channelId === requestedChannelId);
    if (!exists) return;
    autoSelectedRef.current = requestedChannelId;
    const badge = badges.find((b) => b.channelId === requestedChannelId);
    setReadSnapshot(badge?.lastReadAt ?? null);
    setSelectedChannelId(requestedChannelId);
    setFeed(null);
    loadFeed(requestedChannelId);
    markRead(requestedChannelId);
    trackAction("open_channel_from_link", {
      channelId: requestedChannelId,
      channelName: badge?.channelName,
    });
  }, [requestedChannelId, badges, loadFeed, markRead]);

  const handleSelectChannel = (channelId: string) => {
    if (channelId === selectedChannelId) return;
    const badge = badges.find((b) => b.channelId === channelId);
    setReadSnapshot(badge?.lastReadAt ?? null);
    setSelectedChannelId(channelId);
    setFeed(null);
    setSidebarOpen(false);
    loadFeed(channelId);
    markRead(channelId);
    trackAction("open_channel", { channelId, channelName: badge?.channelName });
  };

  const handleLoadMore = useCallback(async () => {
    if (!feed || !selectedChannelId || loadingMore || !feed.pagination.hasMore) return;
    const container = scrollContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    setLoadingMore(true);
    try {
      const nextPage = feed.pagination.page + 1;
      const res = await jitterFetch(
        `/api/channels/feed/${selectedChannelId}?page=${nextPage}&pageSize=${PAGE_SIZE}`,
        undefined,
        { min: 0, max: 500 }
      );
      if (res.ok) {
        const data = (await res.json()) as ChannelFeed;
        setFeed({
          messages: [...feed.messages, ...data.messages],
          lastReadAt: feed.lastReadAt,
          pagination: {
            ...data.pagination,
            total: feed.pagination.total,
            totalPages: feed.pagination.totalPages,
          },
        });
        requestAnimationFrame(() => {
          if (container) {
            const newScrollHeight = container.scrollHeight;
            container.scrollTop = prevScrollTop + (newScrollHeight - prevScrollHeight);
          }
        });
      }
    } catch (e) {
      console.error("Load more failed:", e);
    } finally {
      setLoadingMore(false);
    }
  }, [feed, selectedChannelId, loadingMore]);

  // Auto-scroll to bottom only after the FIRST page renders for a channel
  useEffect(() => {
    if (shouldScrollToBottomRef.current && feed && messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "auto", block: "end" });
      shouldScrollToBottomRef.current = false;
    }
  }, [feed]);

  const sortedBadges = [...badges].sort((a, b) => {
    if (!a.lastMessageAt) return 1;
    if (!b.lastMessageAt) return -1;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  });

  const formatTime = (isoString: string | null) => {
    if (!isoString) return "";
    const d = new Date(isoString);
    return d.toLocaleString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  };

  const formatDate = (isoString: string | null) => {
    if (!isoString) return "";
    const d = new Date(isoString);
    return d.toLocaleDateString("zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };

  // Display messages oldest-first (newest at bottom)
  const displayMessages = feed ? [...feed.messages].reverse() : [];

  return (
    <div className="relative flex h-[calc(100vh-4rem)] bg-gray-50">
      {/* Mobile overlay (md and up: hidden) */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 top-16 z-20 bg-black/30 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar - Channel List */}
      <div
        className={`fixed inset-y-16 left-0 z-30 w-64 bg-white border-r border-gray-200 overflow-y-auto transform transition-transform duration-200 md:static md:translate-x-0 md:inset-y-auto ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between p-4 border-b border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900">直播间</h2>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="md:hidden p-1 rounded text-gray-500 hover:bg-gray-100"
            aria-label="关闭侧栏"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="divide-y divide-gray-100">
          {sortedBadges.map((badge) => (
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
                {badge.hasUnread && (
                  <span
                    className="ml-2 w-2 h-2 rounded-full bg-red-500 flex-shrink-0"
                    aria-label="有未读消息"
                  />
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
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile-only top bar with menu toggle */}
        <div className="md:hidden flex items-center gap-2 px-4 py-2 border-b border-gray-200 bg-white">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSidebarOpen(true)}
            className="gap-1.5"
          >
            <Menu className="w-4 h-4" />
            频道
            {badges.some((b) => b.hasUnread) && (
              <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
            )}
          </Button>
          {selectedChannelId && (
            <span className="text-sm text-gray-700 truncate font-medium">
              {badges.find((b) => b.channelId === selectedChannelId)?.channelName}
            </span>
          )}
        </div>
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto">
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
              {feed.pagination.total !== null && (
                <p className="text-sm text-gray-500 mt-1">
                  共 {feed.pagination.total} 条消息
                </p>
              )}
            </div>

            {feed.pagination.hasMore && (
              <Button
                variant="outline"
                size="sm"
                className="w-full mb-4"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  "加载更早消息"
                )}
              </Button>
            )}

            <div className="space-y-4">
              {displayMessages.map((msg, idx) => {
                const prev = displayMessages[idx - 1];
                const showDivider =
                  !!readSnapshot &&
                  msg.createdAt > readSnapshot &&
                  (!prev || prev.createdAt <= readSnapshot);

                return (
                  <Fragment key={msg.id}>
                    {showDivider && (
                      <div className="flex items-center gap-2 my-2 text-xs text-gray-400">
                        <div className="flex-1 h-px bg-gray-200" />
                        <span>上次看到这</span>
                        <div className="flex-1 h-px bg-gray-200" />
                      </div>
                    )}
                    <Card className="p-4">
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
                  </Fragment>
                );
              })}
              <div ref={messagesEndRef} />
            </div>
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
    </div>
  );
}

