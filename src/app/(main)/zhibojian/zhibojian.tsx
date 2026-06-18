"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  Clock,
  Loader2,
  Menu,
  X,
  Rss,
  MessageSquare,
  ChevronRight,
  Star,
} from "lucide-react";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";
import { formatZhCnDate, formatZhCnDateTime, formatZhCnTime } from "@/lib/format-utils";
import { LinkifiedText } from "@/components/linkified-text";
import { toast } from "sonner";

interface BadgeInfo {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  hasUnread: boolean;
  isStarred: boolean;
  lastReadAt: string | null;
  lastMessageAt: string | null;
}

interface ChannelMeta {
  name: string;
  icon: string | null;
  description: string | null;
}

interface Message {
  id: string;
  content: string;
  images: string | null;
  createdAt: string;
  imagesList: { imageKey: string; ocrText: string | null }[];
}

interface ChannelFeed {
  channel: ChannelMeta | null;
  messages: Message[];
  lastReadAt: string | null;
  pagination: {
    page: number;
    pageSize: number;
    total: number | null;
    totalPages: number | null;
    hasMore: boolean;
    nextCursor: string | null;
  };
}

const PAGE_SIZE = 50;
const BADGES_REFRESH_INTERVAL_MS = 45_000;
const MARK_READ_DEBOUNCE_MS = 30_000;

// SWR fetcher with jitter to spread load across 100+ concurrent users
const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 2000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};

// Format a timestamp as a short relative string ("刚刚", "5 分钟前",
// "2 小时前", "昨天 14:23", "03-15 09:00"). Same-day uses relative;
// older uses absolute date+time.
function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = Date.now();
  const diff = now - d.getTime();
  if (diff < 0) return formatZhCnTime(d, { hour: "2-digit", minute: "2-digit" });
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  const startOfDay = (t: number) => {
    const x = new Date(t);
    x.setHours(0, 0, 0, 0);
    return x.getTime();
  };
  const today = startOfDay(now);
  const that = startOfDay(d.getTime());
  const dayDiff = Math.round((today - that) / 86_400_000);
  if (dayDiff === 1) {
    return `昨天 ${formatZhCnTime(d, { hour: "2-digit", minute: "2-digit" })}`;
  }
  if (dayDiff < 7) {
    return `${dayDiff} 天前`;
  }
  return formatZhCnDate(d, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ZhijianPage() {
  const searchParams = useSearchParams();
  const requestedChannelId = searchParams.get("channelId");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [feed, setFeed] = useState<ChannelFeed | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [readSnapshot, setReadSnapshot] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Keep unread badges fresh without turning every open tab into a DB poller.
  const { data: badgesData, mutate: mutateBadges } = useSWR<{ badges: BadgeInfo[] }>(
    "/api/channels/badges",
    swrFetcher,
    { refreshInterval: BADGES_REFRESH_INTERVAL_MS, revalidateOnFocus: true, dedupingInterval: 10_000 }
  );
  const badges = useMemo(() => badgesData?.badges ?? [], [badgesData?.badges]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const shouldScrollToBottomRef = useRef(false);
  const channelSessionRef = useRef<{ channelId: string; channelName: string | null; startedAt: number } | null>(null);
  const lastMarkReadAtRef = useRef<Map<string, number>>(new Map());

  const finishChannelSession = useCallback((reason: "switch" | "pagehide" | "unmount") => {
    const current = channelSessionRef.current;
    if (!current) return;
    const dwellMs = Date.now() - current.startedAt;
    channelSessionRef.current = null;
    if (dwellMs < 500) return;
    trackAction("channel_dwell", {
      channelId: current.channelId,
      channelName: current.channelName,
      dwellMs,
      reason,
    });
  }, []);

  const beginChannelSession = useCallback((
    channelId: string,
    channelName: string | null | undefined,
    source: "click" | "link",
  ) => {
    finishChannelSession("switch");
    channelSessionRef.current = {
      channelId,
      channelName: channelName ?? null,
      startedAt: Date.now(),
    };
    trackAction(source === "link" ? "open_channel_from_link" : "open_channel", {
      channelId,
      channelName,
    });
  }, [finishChannelSession]);

  useEffect(() => {
    const onPageHide = () => finishChannelSession("pagehide");
    window.addEventListener("pagehide", onPageHide);
    return () => {
      finishChannelSession("unmount");
      window.removeEventListener("pagehide", onPageHide);
    };
  }, [finishChannelSession]);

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
    const now = Date.now();
    const lastMarkedAt = lastMarkReadAtRef.current.get(channelId) ?? 0;
    if (now - lastMarkedAt < MARK_READ_DEBOUNCE_MS) return;
    lastMarkReadAtRef.current.set(channelId, now);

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

  const selectRequestedChannel = useCallback(
    (channelId: string, badge: BadgeInfo | undefined) => {
      setReadSnapshot(badge?.lastReadAt ?? null);
      setSelectedChannelId(channelId);
      setFeed(null);
      loadFeed(channelId);
      markRead(channelId);
      beginChannelSession(channelId, badge?.channelName, "link");
    },
    [beginChannelSession, loadFeed, markRead],
  );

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
    const timer = window.setTimeout(() => {
      selectRequestedChannel(requestedChannelId, badge);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [requestedChannelId, badges, selectRequestedChannel]);

  const handleSelectChannel = (channelId: string) => {
    if (channelId === selectedChannelId) return;
    const badge = badges.find((b) => b.channelId === channelId);
    setReadSnapshot(badge?.lastReadAt ?? null);
    setSelectedChannelId(channelId);
    setFeed(null);
    setSidebarOpen(false);
    loadFeed(channelId);
    markRead(channelId);
    beginChannelSession(channelId, badge?.channelName, "click");
  };

  // Optimistic star toggle. Update SWR cache first so the row moves
  // instantly; revert + toast on failure.
  const [pendingStars, setPendingStars] = useState<Set<string>>(new Set());
  const handleToggleStar = useCallback(
    async (channelId: string, currentStarred: boolean, e: React.MouseEvent) => {
      e.stopPropagation();
      e.preventDefault();
      if (pendingStars.has(channelId)) return;

      setPendingStars((s) => new Set(s).add(channelId));
      const nextStarred = !currentStarred;
      try {
        // Optimistic update
        await mutateBadges(
          (current) => ({
            badges: (current?.badges || []).map((b) =>
              b.channelId === channelId ? { ...b, isStarred: nextStarred } : b
            ),
          }),
          { revalidate: false }
        );

        const res = await jitterFetch(
          `/api/channels/stars/${channelId}`,
          { method: "POST" },
          { min: 0, max: 300 }
        );
        if (!res.ok) {
          // Revert on error
          await mutateBadges(
            (current) => ({
              badges: (current?.badges || []).map((b) =>
                b.channelId === channelId ? { ...b, isStarred: currentStarred } : b
              ),
            }),
            { revalidate: false }
          );
          toast.error("收藏失败，请重试");
        } else {
          trackAction(nextStarred ? "star_channel" : "unstar_channel", {
            channelId,
          });
        }
      } catch {
        // Revert on network error
        await mutateBadges(
          (current) => ({
            badges: (current?.badges || []).map((b) =>
              b.channelId === channelId ? { ...b, isStarred: currentStarred } : b
            ),
          }),
          { revalidate: false }
        );
        toast.error("网络错误");
      } finally {
        setPendingStars((s) => {
          const next = new Set(s);
          next.delete(channelId);
          return next;
        });
      }
    },
    [mutateBadges, pendingStars]
  );

  const handleLoadMore = useCallback(async () => {
    if (!feed || !selectedChannelId || loadingMore || !feed.pagination.hasMore) return;
    const container = scrollContainerRef.current;
    const prevScrollHeight = container?.scrollHeight ?? 0;
    const prevScrollTop = container?.scrollTop ?? 0;

    setLoadingMore(true);
    try {
      const nextPage = feed.pagination.page + 1;
      const cursor = feed.pagination.nextCursor ?? feed.messages.at(-1)?.createdAt;
      const res = await jitterFetch(
        `/api/channels/feed/${selectedChannelId}?page=${nextPage}&pageSize=${PAGE_SIZE}${
          cursor ? `&before=${encodeURIComponent(cursor)}` : ""
        }`,
        undefined,
        { min: 0, max: 500 }
      );
      if (res.ok) {
        const data = (await res.json()) as ChannelFeed;
        setFeed({
          // Carry over the channel meta from the first page — the API
          // returns it on every response but we don't need to overwrite.
          channel: feed.channel ?? data.channel,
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

  // Display messages oldest-first (newest at bottom)
  const displayMessages = feed ? [...feed.messages].reverse() : [];

  // Total unread across all subscribed channels — show in sidebar header.
  const totalUnread = useMemo(
    () => sortedBadges.filter((b) => b.hasUnread).length,
    [sortedBadges]
  );

  // The selected channel's meta (icon/name/description) for the feed header.
  // Prefer the feed's own response (newer data), fall back to the badge.
  const selectedBadge = selectedChannelId
    ? sortedBadges.find((b) => b.channelId === selectedChannelId)
    : null;
  const selectedMeta: ChannelMeta | null = feed?.channel ?? (selectedBadge
    ? { name: selectedBadge.channelName, icon: selectedBadge.channelIcon, description: null }
    : null);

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
      <aside
        className={`fixed inset-y-16 left-0 z-30 w-72 bg-white border-r border-gray-200 overflow-y-auto transform transition-transform duration-200 md:static md:translate-x-0 md:inset-y-auto md:flex md:flex-col ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Sidebar header */}
        <div className="flex-shrink-0 px-5 pt-5 pb-3 border-b border-gray-100">
          <div className="flex items-center justify-between mb-1">
            <h2 className="text-base font-semibold text-gray-900 flex items-center gap-2">
              <Rss className="w-4 h-4 text-sky-600" />
              实时情报流
            </h2>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              className="md:hidden p-1 rounded text-gray-500 hover:bg-gray-100"
              aria-label="关闭侧栏"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-3 text-xs text-gray-500">
            <span>
              <span className="font-semibold text-gray-900 tabular-nums">
                {sortedBadges.length}
              </span>{" "}
              个频道
            </span>
            {totalUnread > 0 && (
              <>
                <span className="w-1 h-1 rounded-full bg-gray-300" />
                <span className="inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                  <span className="font-semibold text-red-600 tabular-nums">
                    {totalUnread}
                  </span>{" "}
                  条未读
                </span>
              </>
            )}
          </div>
        </div>

        {/* Channel list — 1px scroll region. Starred group (常看)
            sits on top; the rest under 其他频道. Within each group,
            rows are sorted by lastMessageAt desc. */}
        <div className="flex-1 overflow-y-auto p-2">
          {sortedBadges.length > 0 ? (
            (() => {
              const starred = sortedBadges.filter((b) => b.isStarred);
              const others = sortedBadges.filter((b) => !b.isStarred);
              return (
                <div className="space-y-3">
                  {starred.length > 0 && (
                    <SidebarGroup
                      label="常用"
                      count={starred.length}
                      showCount
                    >
                      <ul className="space-y-0.5">
                        {starred.map((badge) => (
                          <SidebarRow
                            key={badge.channelId}
                            badge={badge}
                            isActive={selectedChannelId === badge.channelId}
                            isPending={pendingStars.has(badge.channelId)}
                            onSelect={handleSelectChannel}
                            onToggleStar={handleToggleStar}
                          />
                        ))}
                      </ul>
                    </SidebarGroup>
                  )}
                  {others.length > 0 && (
                    <SidebarGroup
                      label={starred.length > 0 ? "其他频道" : undefined}
                      count={others.length}
                    >
                      <ul className="space-y-0.5">
                        {others.map((badge) => (
                          <SidebarRow
                            key={badge.channelId}
                            badge={badge}
                            isActive={selectedChannelId === badge.channelId}
                            isPending={pendingStars.has(badge.channelId)}
                            onSelect={handleSelectChannel}
                            onToggleStar={handleToggleStar}
                          />
                        ))}
                      </ul>
                    </SidebarGroup>
                  )}
                </div>
              );
            })()
          ) : (
            <div className="text-center py-12 px-4">
              <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <MessageSquare className="w-7 h-7 text-gray-400" />
              </div>
              <h3 className="text-sm font-medium text-gray-900 mb-1">
                还没有订阅频道
              </h3>
              <p className="text-xs text-gray-500 mb-4">
                订阅频道后即可查看最新消息
              </p>
              <Link
                href="/channels"
                onClick={() => setSidebarOpen(false)}
                className="inline-flex items-center gap-1 text-sm text-sky-600 hover:text-sky-700 font-medium"
              >
                去订阅
                <ChevronRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </div>
      </aside>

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
            {totalUnread > 0 && (
              <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-red-500 text-white text-[10px] font-semibold tabular-nums">
                {totalUnread}
              </span>
            )}
          </Button>
          {selectedMeta && (
            <span className="text-sm text-gray-700 truncate font-medium">
              {selectedMeta.name}
            </span>
          )}
        </div>
        <div ref={scrollContainerRef} className="flex-1 overflow-y-auto bg-slate-50/45">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
          </div>
        ) : selectedChannelId && feed && selectedMeta ? (
          <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 lg:px-8 xl:max-w-6xl">
            {/* Channel header card */}
            <Card className="mb-5 border-gray-200 bg-white/95 p-5 shadow-[0_1px_0_rgba(15,23,42,0.03)]">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-sky-50 flex items-center justify-center text-2xl flex-shrink-0">
                  {selectedMeta.icon || "📢"}
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="text-xl font-bold text-gray-900 leading-tight">
                    {selectedMeta.name}
                  </h3>
                  {selectedMeta.description && (
                    <p className="text-sm text-gray-500 mt-1 line-clamp-2">
                      {selectedMeta.description}
                    </p>
                  )}
                  <div className="flex items-center gap-4 mt-2 text-xs text-gray-500">
                    {feed.pagination.total !== null && (
                      <span>
                        共{" "}
                        <span className="font-semibold text-gray-700 tabular-nums">
                          {feed.pagination.total.toLocaleString()}
                        </span>{" "}
                        条消息
                      </span>
                    )}
                    {selectedBadge?.lastMessageAt && (
                      <>
                        <span className="w-1 h-1 rounded-full bg-gray-300" />
                        <span>
                          最近更新{" "}
                          <span className="text-gray-700 tabular-nums">
                            {formatRelative(selectedBadge.lastMessageAt)}
                          </span>
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </Card>

            {feed.pagination.hasMore && (
              <Button
                variant="outline"
                size="sm"
                className="w-full mb-4 rounded-lg"
                onClick={handleLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                    加载中
                  </>
                ) : (
                  "加载更早消息"
                )}
              </Button>
            )}

            <div className="space-y-3.5">
              {displayMessages.map((msg, idx) => {
                const prev = displayMessages[idx - 1];
                const showDivider =
                  !!readSnapshot &&
                  msg.createdAt > readSnapshot &&
                  (!prev || prev.createdAt <= readSnapshot);

                return (
                  <Fragment key={msg.id}>
                    {showDivider && (
                      <div className="flex items-center gap-3 my-3 text-xs text-sky-600">
                        <div className="flex-1 h-px bg-sky-200" />
                        <span className="font-medium px-1">
                          以下为新消息
                        </span>
                        <div className="flex-1 h-px bg-sky-200" />
                      </div>
                    )}
                    <Card className="border-gray-200/85 bg-white/95 p-4 shadow-[0_1px_0_rgba(15,23,42,0.03)] transition-colors hover:border-slate-300 sm:p-5">
                      <div className="flex items-start gap-3">
                        <div className="w-9 h-9 rounded-lg bg-sky-50 flex items-center justify-center text-base flex-shrink-0">
                          {selectedMeta.icon || "📢"}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 mb-1.5">
                            <span className="text-xs text-gray-500 tabular-nums">
                              {formatZhCnDateTime(msg.createdAt, {
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </div>
                          {msg.content && (
                            <LinkifiedText
                              text={msg.content}
                              className="block font-serif-cn text-[15.5px] leading-8 text-slate-900"
                            />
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
          <div className="flex items-center justify-center h-full">
            <div className="text-center max-w-sm">
              <div className="w-16 h-16 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
                {sortedBadges.length > 0 ? (
                  <MessageSquare className="w-8 h-8 text-gray-400" />
                ) : (
                  <Rss className="w-8 h-8 text-gray-400" />
                )}
              </div>
              <h3 className="text-base font-semibold text-gray-900 mb-1.5">
                {sortedBadges.length > 0
                  ? "选择策略信源，查看最新盯盘线索"
                  : "还没有接入策略信源"}
              </h3>
              <p className="text-sm text-gray-500 mb-5">
                {sortedBadges.length > 0
                  ? "从左侧列表进入频道，跟踪盘前观点、盘中异动和复盘验证。"
                  : "订阅频道后即可查看最新情报流、OCR 图片解读和链接资料。"}
              </p>
              {sortedBadges.length === 0 && (
                <Link href="/channels">
                  <Button size="sm" className="gap-1.5">
                    接入信源
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

// SidebarGroup — a labelled group of rows. Label is omitted when falsy
// (used for the lone "其他频道" group when no stars exist yet, so we
// don't show a redundant header above the only list).
function SidebarGroup({
  label,
  count,
  showCount = false,
  children,
}: {
  label?: string;
  count: number;
  showCount?: boolean;
  children: React.ReactNode;
}) {
  if (!label) return <>{children}</>;
  return (
    <div>
      <div className="flex items-center justify-between px-3 pt-1 pb-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">
          {label}
        </span>
        {showCount && (
          <span className="text-[10px] font-medium text-gray-400 tabular-nums">
            {count}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function SidebarRow({
  badge,
  isActive,
  isPending,
  onSelect,
  onToggleStar,
}: {
  badge: BadgeInfo;
  isActive: boolean;
  isPending: boolean;
  onSelect: (id: string) => void;
  onToggleStar: (id: string, starred: boolean, e: React.MouseEvent) => void;
}) {
  return (
    <li>
      <div
        className={`group relative flex items-center gap-3 pl-3 pr-1.5 py-2 rounded-lg transition-colors ${
          isActive
            ? "bg-sky-50 text-sky-900"
            : "text-gray-700 hover:bg-gray-50"
        }`}
      >
        <button
          onClick={() => onSelect(badge.channelId)}
          aria-current={isActive ? "true" : undefined}
          className="flex-1 min-w-0 flex items-center gap-3 text-left"
        >
          <div
            className={`relative w-10 h-10 rounded-lg flex items-center justify-center text-lg flex-shrink-0 ${
              isActive ? "bg-sky-100" : "bg-gray-100"
            }`}
          >
            <span>{badge.channelIcon || "📢"}</span>
            {badge.hasUnread && (
              <span
                className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-white"
                aria-label="有未读消息"
              />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <span
              className={`block truncate text-sm ${
                isActive ? "font-semibold" : "font-medium"
              }`}
            >
              {badge.channelName}
            </span>
            <div className="flex items-center gap-1 mt-0.5 text-[11px] text-gray-400 tabular-nums">
              {badge.lastMessageAt ? (
                <>
                  <Clock className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">
                    {formatRelative(badge.lastMessageAt)}
                  </span>
                </>
              ) : (
                <span>暂无更新</span>
              )}
            </div>
          </div>
        </button>

        {/* Star toggle — always visible & filled when starred, otherwise
            appears on row hover. Click is scoped to the button so the
            underlying select-channel handler doesn't fire. */}
        <button
          onClick={(e) => onToggleStar(badge.channelId, badge.isStarred, e)}
          disabled={isPending}
          aria-label={badge.isStarred ? "取消收藏" : "收藏频道"}
          aria-pressed={badge.isStarred}
          className={`flex-shrink-0 w-8 h-8 rounded-md flex items-center justify-center transition-all disabled:opacity-50 ${
            badge.isStarred
              ? "text-amber-500 hover:bg-amber-50"
              : "text-gray-300 opacity-0 group-hover:opacity-100 hover:text-amber-500 hover:bg-amber-50 focus-visible:opacity-100"
          }`}
        >
          <Star
            className="w-4 h-4"
            fill={badge.isStarred ? "currentColor" : "none"}
            strokeWidth={badge.isStarred ? 1.5 : 2}
          />
        </button>

        {isActive && (
          <ChevronRight className="w-4 h-4 text-sky-500 flex-shrink-0 mr-1" />
        )}
      </div>
    </li>
  );
}

