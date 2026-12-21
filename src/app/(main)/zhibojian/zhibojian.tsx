"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR from "swr";
import { jitterFetch, sleep, jitterMs } from "@/lib/jitterFetch";
import { trackAction } from "@/lib/track";
import { toast } from "sonner";
import type {
  ChannelBadgeInfo,
  ChannelFeed,
  ChannelFeedMeta,
  ChannelSearchPage,
  ChannelSearchResult,
} from "@/lib/channel-feed-types";
import { ChannelFeedView } from "./channel-feed-view-v2";
import { BackToTop } from "@/components/back-to-top";
import { ChannelSidebar } from "./channel-sidebar";


const PAGE_SIZE = 50;
const SEARCH_PAGE_SIZE = 12;
const BADGES_REFRESH_INTERVAL_MS = 45_000;
const MARK_READ_DEBOUNCE_MS = 30_000;

// SWR fetcher with jitter to spread load across 100+ concurrent users
const swrFetcher = async (url: string) => {
  await sleep(jitterMs(0, 2000));
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Request failed: ${res.status}`);
  return res.json();
};


export default function ZhijianPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedChannelId = searchParams.get("channelId");
  const requestedMessageId = searchParams.get("messageId");
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [feed, setFeed] = useState<ChannelFeed | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [readSnapshot, setReadSnapshot] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<ChannelSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchLoadingMore, setSearchLoadingMore] = useState(false);
  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchNextCursor, setSearchNextCursor] = useState<string | null>(null);
  const [searchPendingMessageId, setSearchPendingMessageId] = useState<string | null>(null);

  // Keep unread badges fresh without turning every open tab into a DB poller.
  const { data: badgesData, mutate: mutateBadges } = useSWR<{ badges: ChannelBadgeInfo[] }>(
    "/api/channels/badges",
    swrFetcher,
    { refreshInterval: BADGES_REFRESH_INTERVAL_MS, revalidateOnFocus: true, dedupingInterval: 10_000 }
  );
  const badges = useMemo(() => badgesData?.badges ?? [], [badgesData?.badges]);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const searchRequestSeqRef = useRef(0);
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

  const replaceZhibojianUrl = useCallback((channelId: string | null, messageId?: string | null) => {
    const next = new URLSearchParams(searchParams.toString());
    if (channelId) next.set("channelId", channelId);
    else next.delete("channelId");
    if (messageId) next.set("messageId", messageId);
    else next.delete("messageId");
    const query = next.toString();
    router.replace(query ? `/zhibojian?${query}` : "/zhibojian", { scroll: false });
  }, [router, searchParams]);

  const loadFeed = useCallback(async (
    channelId: string,
    opts?: { silent?: boolean; focusMessageId?: string | null },
  ) => {
    const silent = opts?.silent === true;
    const focusMessageId = opts?.focusMessageId?.trim() || null;
    if (!silent) setLoading(true);
    try {
      const res = await jitterFetch(
        `/api/channels/feed/${channelId}?page=1&pageSize=${PAGE_SIZE}${
          focusMessageId ? `&messageId=${encodeURIComponent(focusMessageId)}` : ""
        }`,
        undefined,
        { min: 0, max: 500 }
      );
      if (res.ok) {
        const data = (await res.json()) as ChannelFeed;
        setFeed(data);
        setActiveMessageId(data.focusMessageId ?? focusMessageId);
        // 静默刷新(SSE 推送触发)不强制滚到底,避免打断正在翻看历史的用户。
        if (!silent) shouldScrollToBottomRef.current = !focusMessageId;
      }
    } catch (e) {
      console.error("Feed load failed:", e);
    } finally {
      if (!silent) setLoading(false);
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
    (channelId: string, badge: ChannelBadgeInfo | undefined) => {
      setReadSnapshot(badge?.lastReadAt ?? null);
      setSelectedChannelId(channelId);
      setFeed(null);
      setActiveMessageId(requestedMessageId);
      loadFeed(channelId, { focusMessageId: requestedMessageId });
      markRead(channelId);
      beginChannelSession(channelId, badge?.channelName, "link");
    },
    [beginChannelSession, loadFeed, markRead, requestedMessageId],
  );

  // If the URL contains ?channelId=... and the badges have loaded,
  // auto-select that channel once.
  const autoSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedChannelId) return;
    const autoSelectedKey = `${requestedChannelId}:${requestedMessageId ?? ""}`;
    if (autoSelectedRef.current === autoSelectedKey) return;
    if (badges.length === 0) return;
    const exists = badges.some((b) => b.channelId === requestedChannelId);
    if (!exists) return;
    autoSelectedRef.current = autoSelectedKey;
    const badge = badges.find((b) => b.channelId === requestedChannelId);
    const timer = window.setTimeout(() => {
      selectRequestedChannel(requestedChannelId, badge);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [requestedChannelId, requestedMessageId, badges, selectRequestedChannel]);

  // 服务端推送(SSE):当前频道有新消息时即时(防抖)重取 feed。
  // EventSource 同源自动带 cookie 鉴权;断线由浏览器自动重连,badges 45s 轮询作兜底。
  useEffect(() => {
    if (!selectedChannelId) return;
    const channelId = selectedChannelId;
    let debounceTimer: ReturnType<typeof setTimeout> | undefined;
    const es = new EventSource(`/api/channels/stream/${channelId}`);
    es.addEventListener("new-message", () => {
      if (activeMessageId) return;
      // 合并突发:连发多条只触发一次重取。
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        loadFeed(channelId, { silent: true });
        markRead(channelId);
      }, 800);
    });
    es.onerror = () => {
      // EventSource 会自动重连,这里静默即可(有 badge 轮询兜底)。
    };
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      es.close();
    };
  }, [selectedChannelId, activeMessageId, loadFeed, markRead]);

  const handleSelectChannel = (channelId: string) => {
    if (channelId === selectedChannelId) return;
    const badge = badges.find((b) => b.channelId === channelId);
    setReadSnapshot(badge?.lastReadAt ?? null);
    setSelectedChannelId(channelId);
    setFeed(null);
    setActiveMessageId(null);
    setSidebarOpen(false);
    replaceZhibojianUrl(channelId, null);
    loadFeed(channelId);
    markRead(channelId);
    beginChannelSession(channelId, badge?.channelName, "click");
  };

  useEffect(() => {
    const query = searchQuery.trim();
    if (query.length < 2) {
      setSearchResults([]);
      setSearchLoading(false);
      setSearchLoadingMore(false);
      setSearchHasMore(false);
      setSearchNextCursor(null);
      return;
    }

    const controller = new AbortController();
    const requestSeq = ++searchRequestSeqRef.current;
    const timer = window.setTimeout(async () => {
      setSearchLoading(true);
      setSearchLoadingMore(false);
      try {
        const res = await fetch(
          `/api/channels/search?q=${encodeURIComponent(query)}&limit=${SEARCH_PAGE_SIZE}`,
          { signal: controller.signal }
        );
        if (!res.ok) throw new Error(`Search failed: ${res.status}`);
        const data = (await res.json()) as ChannelSearchPage;
        if (controller.signal.aborted || requestSeq !== searchRequestSeqRef.current) return;
        setSearchResults(data.items ?? []);
        setSearchHasMore(Boolean(data.hasMore));
        setSearchNextCursor(data.nextCursor ?? null);
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          console.error("Search failed:", error);
          setSearchResults([]);
          setSearchHasMore(false);
          setSearchNextCursor(null);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearchLoading(false);
        }
      }
    }, 300);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [searchQuery]);

  const handleLoadMoreSearch = useCallback(async () => {
    const query = searchQuery.trim();
    if (query.length < 2 || searchLoading || searchLoadingMore || !searchHasMore || !searchNextCursor) return;

    setSearchLoadingMore(true);
    const currentSeq = searchRequestSeqRef.current;
    try {
      const res = await fetch(
        `/api/channels/search?q=${encodeURIComponent(query)}&limit=${SEARCH_PAGE_SIZE}&cursor=${encodeURIComponent(searchNextCursor)}`,
      );
      if (!res.ok) throw new Error(`Search failed: ${res.status}`);
      const data = (await res.json()) as ChannelSearchPage;
      if (currentSeq !== searchRequestSeqRef.current) return;

      setSearchResults((current) => {
        const seen = new Set(current.map((item) => item.messageId));
        const appended = (data.items ?? []).filter((item) => !seen.has(item.messageId));
        return appended.length > 0 ? [...current, ...appended] : current;
      });
      setSearchHasMore(Boolean(data.hasMore));
      setSearchNextCursor(data.nextCursor ?? null);
    } catch (error) {
      console.error("Search load more failed:", error);
    } finally {
      if (currentSeq === searchRequestSeqRef.current) {
        setSearchLoadingMore(false);
      }
    }
  }, [searchHasMore, searchLoading, searchLoadingMore, searchNextCursor, searchQuery]);

  const handleSelectSearchResult = useCallback(async (item: ChannelSearchResult) => {
    const badge = badges.find((row) => row.channelId === item.channelId);
    setReadSnapshot(badge?.lastReadAt ?? null);
    setSelectedChannelId(item.channelId);
    setFeed(null);
    setSidebarOpen(false);
    setSearchPendingMessageId(item.messageId);
    replaceZhibojianUrl(item.channelId, item.messageId);
    beginChannelSession(item.channelId, item.channelName, "click");
    trackAction("search_channel_message", {
      channelId: item.channelId,
      messageId: item.messageId,
      queryLength: searchQuery.trim().length,
    });

    try {
      await loadFeed(item.channelId, { focusMessageId: item.messageId });
      await markRead(item.channelId);
    } finally {
      setSearchPendingMessageId(null);
    }
  }, [badges, beginChannelSession, loadFeed, markRead, replaceZhibojianUrl, searchQuery]);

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
          focusMessageId: feed.focusMessageId,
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

  useEffect(() => {
    if (!activeMessageId || loading) return;
    const el = document.getElementById(`message-${activeMessageId}`);
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }, [activeMessageId, loading, feed]);

  const sortedBadges = useMemo(() => [...badges].sort((a, b) => {
    if (!a.lastMessageAt) return 1;
    if (!b.lastMessageAt) return -1;
    return new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime();
  }), [badges]);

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
  const selectedMeta: ChannelFeedMeta | null = feed?.channel ?? (selectedBadge
    ? { name: selectedBadge.channelName, icon: selectedBadge.channelIcon, description: null }
    : null);

  return (
    <div className="relative flex h-[calc(100vh-4rem)] overflow-hidden bg-gray-50">
      {/* Mobile overlay (md and up: hidden) */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 top-16 z-20 bg-black/30 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* 移动端:菜单收起时,左缘常驻一个"把手",一指即可重新拉出抽屉。
          仅移动端显示(md:hidden),PC 端侧栏常驻、不需要。 */}
      {!sidebarOpen && (
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          aria-label="打开频道列表"
          className="fixed left-0 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-1 rounded-r-xl border border-l-0 border-gray-200 bg-white/95 py-3 pl-1 pr-1.5 shadow-sm backdrop-blur active:bg-gray-100 md:hidden"
        >
          <ChevronRight className="h-5 w-5 text-sky-600" />
          {totalUnread > 0 && (
            <span className="inline-flex h-[1.1rem] min-w-[1.1rem] items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold tabular-nums text-white">
              {totalUnread}
            </span>
          )}
        </button>
      )}

      <ChannelSidebar
        isOpen={sidebarOpen}
        badges={sortedBadges}
        selectedChannelId={selectedChannelId}
        pendingStars={pendingStars}
        onClose={() => setSidebarOpen(false)}
        onSelect={handleSelectChannel}
        onToggleStar={handleToggleStar}
      />

      <ChannelFeedView
        loading={loading}
        loadingMore={loadingMore}
        searchQuery={searchQuery}
        searchResults={searchResults}
        searchLoading={searchLoading}
        searchLoadingMore={searchLoadingMore}
        searchHasMore={searchHasMore}
        searchPendingMessageId={searchPendingMessageId}
        selectedChannelId={selectedChannelId}
        selectedBadge={selectedBadge}
        selectedMeta={selectedMeta}
        feed={feed}
        displayMessages={displayMessages}
        readSnapshot={readSnapshot}
        activeMessageId={activeMessageId}
        sortedBadgeCount={sortedBadges.length}
        scrollContainerRef={scrollContainerRef}
        messagesEndRef={messagesEndRef}
        onSearchQueryChange={setSearchQuery}
        onSelectSearchResult={handleSelectSearchResult}
        onLoadMoreSearch={handleLoadMoreSearch}
        onLoadMore={handleLoadMore}
      />
      {/* 消息流滚在自己的容器里，所以浮标监听那个容器而不是 window */}
      <BackToTop scrollRef={scrollContainerRef} />
    </div>
  );
}


