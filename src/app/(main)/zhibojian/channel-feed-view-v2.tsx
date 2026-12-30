"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronRight,
  ExternalLink,
  Headphones,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Rss,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { LinkifiedText } from "@/components/linkified-text";
import { formatRelativeZhCn, formatZhCnDateTime } from "@/lib/format-utils";
import { OverrideMenu, type OverrideTargetChoicePayload } from "@/components/report-kit";
import { TRADING_ACTION_LABELS } from "@/lib/trading-signal";
import type { TradingAction } from "@/lib/trading-signal";
import type { OverrideKind } from "@/lib/signal-actions";
import { cn } from "@/lib/utils";
import type {
  ChannelBadgeInfo,
  ChannelFeed,
  ChannelFeedMessage,
  ChannelFeedMeta,
  ChannelSearchResult,
} from "@/lib/channel-feed-types";

/**
 * 消息左边的色条。
 *
 * 盘中买卖用红绿（一眼看出今天动了手）；
 * 复盘 / 盘前计划用靛蓝和灰 —— 这一档说的是回头看和往前看，
 * 和「今天买入 600519」是完全不同的两类信息，不能混在一起看。
 */
const SIGNAL_BORDER_CLASSES: Partial<Record<TradingAction, string>> = {
  buy: "border-l-2 border-l-red-400",
  sell: "border-l-2 border-l-emerald-400",
  plan: "border-l-2 border-l-indigo-400",
  review: "border-l-2 border-l-slate-400",
};

/** 动作徽章。复盘/盘前计划带一圈描边 —— 看着就是个「标签」而不是实心药丸。 */
const SIGNAL_BADGE_CLASSES: Partial<Record<TradingAction, string>> = {
  buy: "bg-red-50 text-red-700",
  sell: "bg-emerald-50 text-emerald-700",
  watch: "bg-sky-50 text-sky-700",
  position: "bg-amber-50 text-amber-800",
  board: "bg-violet-50 text-violet-700",
  plan: "bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200",
  review: "bg-slate-100 text-slate-600 ring-1 ring-slate-300",
  research: "bg-amber-50 text-amber-900 ring-1 ring-amber-200",
};

/**
 * 正文里已经出现过的链接就不再单列了 —— LinkifiedText 已经把它变成可点的 <a>。
 * 只补那些「正文里根本没有 URL」的（富文本 href、卡片链接、语音/文件下载地址）。
 */
function linksNotInContent(
  links: ChannelFeedMessage["links"],
  content: string,
): NonNullable<ChannelFeedMessage["links"]> {
  if (!links || links.length === 0) return [];
  // 正文里的 &amp; 要先还原成 &，否则和表里的 URL 对不上，同一个链接会显示两遍
  const body = (content ?? "").replace(/&amp;/gi, "&");
  return links.filter((link) => {
    if (!link.url) return false;
    return !body.includes(link.url);
  });
}

interface ChannelFeedViewProps {
  loading: boolean;
  loadingMore: boolean;
  searchQuery: string;
  searchResults: ChannelSearchResult[];
  searchLoading: boolean;
  searchLoadingMore: boolean;
  searchHasMore: boolean;
  searchPendingMessageId: string | null;
  selectedChannelId: string | null;
  selectedBadge: ChannelBadgeInfo | null | undefined;
  selectedMeta: ChannelFeedMeta | null;
  feed: ChannelFeed | null;
  displayMessages: ChannelFeed["messages"];
  readSnapshot: string | null;
  activeMessageId: string | null;
  sortedBadgeCount: number;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  onSearchQueryChange: (value: string) => void;
  onSelectSearchResult: (item: ChannelSearchResult) => void;
  onLoadMoreSearch: () => void;
  onLoadMore: () => void;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlightSearchMatch(text: string, query: string) {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) return text;

  const pattern = new RegExp(`(${escapeRegExp(normalizedQuery)})`, "ig");
  const parts = text.split(pattern);
  if (parts.length === 1) return text;

  return parts.map((part, index) => (
    part.toLowerCase() === normalizedQuery.toLowerCase()
      ? (
        <mark
          key={`${part}-${index}`}
          className="rounded-sm bg-amber-100 px-0.5 text-slate-900"
        >
          {part}
        </mark>
      )
      : <Fragment key={`${part}-${index}`}>{part}</Fragment>
  ));
}

function normalizeSpeechText(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .trim();
}

function buildSpeechChunks(text: string, maxLength = 140): string[] {
  const normalized = normalizeSpeechText(text);
  if (!normalized) return [];

  const segments = normalized
    .split(/(?<=[。！？；.!?;])\s+|\n+/)
    .map((segment) => segment.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = "";
  for (const segment of segments) {
    if (!current) {
      current = segment;
      continue;
    }
    if (`${current} ${segment}`.length <= maxLength) {
      current = `${current} ${segment}`;
    } else {
      chunks.push(current);
      current = segment;
    }
  }
  if (current) chunks.push(current);

  return chunks.flatMap((chunk) => {
    if (chunk.length <= maxLength) return [chunk];
    const parts: string[] = [];
    for (let index = 0; index < chunk.length; index += maxLength) {
      parts.push(chunk.slice(index, index + maxLength));
    }
    return parts;
  });
}

export function ChannelFeedView({
  loading,
  loadingMore,
  searchQuery,
  searchResults,
  searchLoading,
  searchLoadingMore,
  searchHasMore,
  searchPendingMessageId,
  selectedChannelId,
  selectedBadge,
  selectedMeta,
  feed,
  displayMessages,
  readSnapshot,
  activeMessageId,
  sortedBadgeCount,
  scrollContainerRef,
  messagesEndRef,
  onSearchQueryChange,
  onSelectSearchResult,
  onLoadMoreSearch,
  onLoadMore,
}: ChannelFeedViewProps) {
  const trimmedSearchQuery = searchQuery.trim();
  const searchLayerRef = useRef<HTMLDivElement | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [overrides, setOverrides] = useState<Map<string, OverrideKind>>(new Map());
  const [pendingOverride, setPendingOverride] = useState<string | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  // The override affordance depends on the session role alone, so it loads on
  // its own and is not coupled to the message feed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/session", { cache: "no-store" });
        if (!res.ok) return;
        const session = await res.json();
        if (!cancelled) setIsAdmin(session?.user?.role === "admin");
      } catch {
        // Not signed in or the read failed; the entry stays hidden.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const OVERRIDE_OPTIONS: { kind: OverrideKind; label: string }[] = [
    { kind: "buy", label: "买入" },
    { kind: "sell", label: "卖出" },
    { kind: "watch", label: "关注" },
    { kind: "position", label: "持仓" },
    { kind: "board", label: "板块" },
    { kind: "experience", label: "个人经验" },
    { kind: "research", label: "研报" },
    { kind: "plan", label: "盘前计划" },
    { kind: "review", label: "复盘" },
    { kind: "noise", label: "噪声" },
  ];

  const applyOverride = async (
    messageId: string,
    kind: OverrideKind,
    targets?: OverrideTargetChoicePayload,
  ) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch("/api/channel/signal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, kind, ...targets }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `改判失败（${res.status}）`);
      }
      setOverrides((prev) => {
        const next = new Map(prev);
        next.set(messageId, kind);
        return next;
      });
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "改判失败");
    } finally {
      setPendingOverride(null);
    }
  };

  const revertOverride = async (messageId: string) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch(`/api/channel/signal-overrides?messageId=${encodeURIComponent(messageId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error(`撤销失败（${res.status}）`);
      setOverrides((prev) => {
        const next = new Map(prev);
        next.delete(messageId);
        return next;
      });
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "撤销失败");
    } finally {
      setPendingOverride(null);
    }
  };
  const searchResultsRef = useRef<HTMLDivElement | null>(null);
  const searchLoadMoreRef = useRef<HTMLDivElement | null>(null);
  const [searchPanelOpen, setSearchPanelOpen] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [speechStatus, setSpeechStatus] = useState<"idle" | "speaking" | "paused">("idle");
  const speechSynthRef = useRef<SpeechSynthesis | null>(null);
  const speechChunksRef = useRef<string[]>([]);
  const speechChunkIndexRef = useRef(0);
  const speechMessageIdRef = useRef<string | null>(null);
  const speechVoiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const showSearchPanel = searchPanelOpen && trimmedSearchQuery.length >= 2;

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    speechSynthRef.current = synth;
    setSpeechSupported(true);

    const pickVoice = () => {
      const voices = synth.getVoices();
      const zhVoice = voices.find((voice) => /zh(-|_)?(CN|Hans)?/i.test(voice.lang))
        ?? voices.find((voice) => voice.lang.toLowerCase().startsWith("zh"))
        ?? voices[0]
        ?? null;
      speechVoiceRef.current = zhVoice;
    };

    pickVoice();
    synth.addEventListener?.("voiceschanged", pickVoice);
    return () => {
      synth.cancel();
      synth.removeEventListener?.("voiceschanged", pickVoice);
    };
  }, []);

  const cancelSpeech = () => {
    const synth = speechSynthRef.current;
    if (synth) synth.cancel();
    speechChunksRef.current = [];
    speechChunkIndexRef.current = 0;
    speechMessageIdRef.current = null;
    setSpeakingMessageId(null);
    setSpeechStatus("idle");
  };

  const speakNextChunk = () => {
    const synth = speechSynthRef.current;
    if (!synth) return;
    const nextChunk = speechChunksRef.current[speechChunkIndexRef.current];
    if (!nextChunk) {
      cancelSpeech();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(nextChunk);
    utterance.lang = speechVoiceRef.current?.lang || "zh-CN";
    if (speechVoiceRef.current) utterance.voice = speechVoiceRef.current;
    utterance.rate = 1;
    utterance.pitch = 1;
    utterance.onstart = () => {
      setSpeechStatus("speaking");
    };
    utterance.onend = () => {
      speechChunkIndexRef.current += 1;
      speakNextChunk();
    };
    utterance.onerror = () => {
      cancelSpeech();
    };
    synth.speak(utterance);
  };

  const toggleSpeech = (messageId: string, content: string) => {
    const synth = speechSynthRef.current;
    if (!synth) return;

    if (speechMessageIdRef.current === messageId) {
      if (synth.speaking && !synth.paused) {
        synth.pause();
        setSpeechStatus("paused");
        return;
      }
      if (synth.paused) {
        synth.resume();
        setSpeechStatus("speaking");
        return;
      }
    }

    const chunks = buildSpeechChunks(content);
    if (chunks.length === 0) return;

    synth.cancel();
    speechChunksRef.current = chunks;
    speechChunkIndexRef.current = 0;
    speechMessageIdRef.current = messageId;
    setSpeakingMessageId(messageId);
    setSpeechStatus("speaking");
    speakNextChunk();
  };

  useEffect(() => {
    if (trimmedSearchQuery.length < 2) {
      setSearchPanelOpen(false);
    }
  }, [trimmedSearchQuery]);

  useEffect(() => {
    if (!searchPanelOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!searchLayerRef.current) return;
      if (searchLayerRef.current.contains(event.target as Node)) return;
      setSearchPanelOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSearchPanelOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [searchPanelOpen]);

  useEffect(() => {
    if (!showSearchPanel || !searchHasMore || searchLoading || searchLoadingMore) return;
    const root = searchResultsRef.current;
    const target = searchLoadMoreRef.current;
    if (!root || !target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMoreSearch();
        }
      },
      {
        root,
        rootMargin: "0px 0px 160px 0px",
      },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [onLoadMoreSearch, searchHasMore, searchLoading, searchLoadingMore, showSearchPanel]);

  useEffect(() => {
    cancelSpeech();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChannelId]);

  useEffect(() => () => {
    cancelSpeech();
  }, []);

  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      {overrideError && (
        <div className="mx-4 mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">
          {overrideError}
        </div>
      )}
      {selectedMeta && (
        <div className="border-b border-gray-200 bg-white px-4 py-2 md:hidden">
          <span className="truncate text-sm font-medium text-gray-700">
            {selectedMeta.name}
          </span>
        </div>
      )}

      <div className="border-b border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-5xl xl:max-w-6xl">
          <div ref={searchLayerRef} className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={searchQuery}
              onChange={(event) => {
                onSearchQueryChange(event.target.value);
                setSearchPanelOpen(true);
              }}
              onFocus={() => {
                if (trimmedSearchQuery.length >= 2) {
                  setSearchPanelOpen(true);
                }
              }}
              placeholder="搜索频道消息"
              className="h-10 rounded-xl border-gray-200 bg-slate-50 pl-9 pr-10 text-sm shadow-none focus-visible:bg-white"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange("")}
                aria-label="清空搜索"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
              >
                <X className="h-4 w-4" />
              </button>
            )}

            {showSearchPanel && (
              <div className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-10 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-[0_14px_34px_rgba(15,23,42,0.08)]">
                {searchLoading ? (
                  <div className="flex items-center gap-2 px-4 py-4 text-sm text-gray-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>{"\u6B63\u5728\u641C\u7D22"}</span>
                  </div>
                ) : searchResults.length > 0 ? (
                  <div ref={searchResultsRef} className="max-h-[24rem] overflow-y-auto py-1.5">
                    {searchResults.map((item) => {
                      const isPending = searchPendingMessageId === item.messageId;
                      return (
                        <button
                          key={item.messageId}
                          type="button"
                          onClick={() => {
                            setSearchPanelOpen(false);
                            onSelectSearchResult(item);
                          }}
                          disabled={isPending}
                          className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 disabled:opacity-60"
                        >
                          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-base">
                            {item.channelIcon || "#"}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                              <span className="truncate text-[15px] font-semibold text-slate-900">
                                {item.channelName}
                              </span>
                              <span className="flex-shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                                {formatZhCnDateTime(item.createdAt, {
                                  month: "2-digit",
                                  day: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 text-sm leading-6 text-slate-600">
                              {highlightSearchMatch(item.snippet, trimmedSearchQuery)}
                            </p>
                          </div>
                          {isPending && <Loader2 className="mt-0.5 h-4 w-4 animate-spin text-sky-600" />}
                        </button>
                      );
                    })}
                    {(searchHasMore || searchLoadingMore) && (
                      <div
                        ref={searchLoadMoreRef}
                        className="flex items-center justify-center gap-2 px-4 py-3 text-xs text-slate-500"
                      >
                        {searchLoadingMore ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>正在加载更多</span>
                          </>
                        ) : (
                          <span>下拉加载更多</span>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="px-4 py-4 text-sm text-gray-500">
                    {"\u672A\u627E\u5230\u5339\u914D\u5185\u5BB9"}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto bg-slate-50/45">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : selectedChannelId && feed && selectedMeta ? (
          <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 lg:px-8 xl:max-w-6xl">
            <Card className="mb-5 border-gray-200 bg-white/95 p-5 shadow-[0_1px_0_rgba(15,23,42,0.03)]">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-xl bg-sky-50 text-2xl">
                  {selectedMeta.icon || "#"}
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="text-xl font-bold tracking-tight text-slate-900">
                    {selectedMeta.name}
                  </h3>
                  {selectedMeta.description && (
                    <p className="mt-1 line-clamp-2 text-sm text-gray-500">
                      {selectedMeta.description}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-4 text-xs text-gray-500">
                    {feed.pagination.total !== null && (
                      <span>
                        {"\u5171"}{" "}
                        <span className="font-semibold tabular-nums text-gray-700">
                          {feed.pagination.total.toLocaleString()}
                        </span>
                      </span>
                    )}
                    {selectedBadge?.lastMessageAt && (
                      <>
                        <span className="h-1 w-1 rounded-full bg-gray-300" />
                        <span>
                          {"\u6700\u8FD1\u66F4\u65B0"}{" "}
                          <span className="tabular-nums text-gray-700">
                            {formatRelativeZhCn(selectedBadge.lastMessageAt)}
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
                className="mb-4 w-full rounded-lg"
                onClick={onLoadMore}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <>
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                    {"\u52A0\u8F7D\u4E2D"}
                  </>
                ) : (
                  "\u52A0\u8F7D\u66F4\u65E9\u6D88\u606F"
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
                      <div className="my-3 flex items-center gap-3 text-xs text-sky-600">
                        <div className="h-px flex-1 bg-sky-200" />
                        <span className="px-1 font-medium">{"\u4EE5\u4E0B\u4E3A\u65B0\u6D88\u606F"}</span>
                        <div className="h-px flex-1 bg-sky-200" />
                      </div>
                    )}
                    <Card
                      id={`message-${msg.id}`}
                      className={`scroll-mt-28 border-gray-200/85 bg-white/95 p-4 shadow-[0_1px_0_rgba(15,23,42,0.03)] transition-colors hover:border-slate-300 sm:p-5 ${
                        msg.id === activeMessageId ? "border-sky-300 bg-sky-50/70 ring-1 ring-sky-100" : ""
                      } ${
                        // 有信号的消息左边描一道色，买卖一眼可辨
                        msg.tradingSignal
                          ? (SIGNAL_BORDER_CLASSES[msg.tradingSignal.action] ?? "")
                          : ""
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-base">
                          {selectedMeta.icon || "#"}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="mb-1.5 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                                {formatZhCnDateTime(msg.createdAt, {
                                  month: "2-digit",
                                  day: "2-digit",
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              {msg.tradingSignal && (
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.5 font-mono text-[10px] font-medium",
                                    SIGNAL_BADGE_CLASSES[msg.tradingSignal.action]
                                      ?? "bg-amber-50 text-amber-800",
                                  )}
                                  title={`命中：${msg.tradingSignal.matched.join("、")}`}
                                >
                                  {TRADING_ACTION_LABELS[msg.tradingSignal.action]}
                                </span>
                              )}
                              {isAdmin && (
                                <OverrideMenu
                                  messageId={msg.id}
                                  current={overrides.get(msg.id) ?? null}
                                  options={OVERRIDE_OPTIONS}
                                  onSet={(id, kind, targets) => {
                                    void applyOverride(id, kind, targets);
                                  }}
                                  onClear={(id) => {
                                    void revertOverride(id);
                                  }}
                                  disabled={pendingOverride === msg.id}
                                />
                              )}
                              <Button
                                type="button"
                                variant={speakingMessageId === msg.id ? "secondary" : "ghost"}
                                size="icon-xs"
                                title={
                                  !speechSupported
                                    ? "浏览器不支持朗读"
                                    : speakingMessageId === msg.id
                                      ? speechStatus === "paused"
                                        ? "继续朗读"
                                        : "暂停朗读"
                                      : "朗读本条内容"
                                }
                                aria-label={
                                  !speechSupported
                                    ? "浏览器不支持朗读"
                                    : speakingMessageId === msg.id
                                      ? speechStatus === "paused"
                                        ? "继续朗读"
                                        : "暂停朗读"
                                      : "朗读本条内容"
                                }
                                disabled={!speechSupported || !msg.content}
                                className={`h-6 w-6 rounded-md ${
                                  speakingMessageId === msg.id
                                    ? "text-sky-700"
                                    : "text-gray-400 hover:text-sky-700"
                                }`}
                                onClick={() => toggleSpeech(msg.id, msg.content || "")}
                              >
                                {speakingMessageId === msg.id ? (
                                  speechStatus === "paused"
                                    ? <Play className="h-3 w-3" />
                                    : <Pause className="h-3 w-3" />
                                ) : (
                                  <Headphones className="h-3 w-3" />
                                )}
                              </Button>
                            </div>
                          </div>
                          {msg.content && (
                            <LinkifiedText
                              text={msg.content}
                              highlights={msg.tradingHighlights}
                              className="block font-serif-cn text-[15px] leading-7 text-slate-700"
                            />
                          )}
                          {linksNotInContent(msg.links, msg.content).length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {linksNotInContent(msg.links, msg.content).map((link, index) => (
                                <a
                                  key={link.id ?? `${link.url}-${index}`}
                                  href={link.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-6 items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 font-mono text-[10px] font-medium text-sky-700 transition-colors hover:border-sky-300 hover:bg-sky-100"
                                  title={link.url}
                                >
                                  <ExternalLink className="h-3 w-3" />
                                  {link.urlType === "docx" ? "研报原文" : `链接 ${index + 1}`}
                                </a>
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
          <div className="flex h-full items-center justify-center">
            <div className="max-w-sm text-center">
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-gray-100">
                {sortedBadgeCount > 0 ? (
                  <MessageSquare className="h-8 w-8 text-gray-400" />
                ) : (
                  <Rss className="h-8 w-8 text-gray-400" />
                )}
              </div>
              <h3 className="mb-1.5 text-[15px] font-semibold leading-6 text-slate-900">
                {sortedBadgeCount > 0
                  ? "\u9009\u62E9\u4E00\u4E2A\u9891\u9053\u67E5\u770B\u76F4\u64AD\u95F4\u6D88\u606F"
                  : "\u8FD8\u6CA1\u6709\u5DF2\u8BA2\u9605\u9891\u9053"}
              </h3>
              <p className="mb-5 text-sm text-gray-500">
                {sortedBadgeCount > 0
                  ? "\u4ECE\u5DE6\u4FA7\u5217\u8868\u8FDB\u5165\u9891\u9053\uFF0C\u67E5\u770B\u6700\u65B0\u6D88\u606F\u6D41\u3002"
                  : "\u8BA2\u9605\u9891\u9053\u540E\uFF0C\u76F4\u64AD\u95F4\u6D88\u606F\u4F1A\u51FA\u73B0\u5728\u8FD9\u91CC\u3002"}
              </p>
              {sortedBadgeCount === 0 && (
                <Link href="/channels">
                  <Button size="sm" className="gap-1.5">
                    {"\u6D4F\u89C8\u9891\u9053"}
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              )}
            </div>
          </div>
        )}
      </div>

      {selectedChannelId && selectedMeta && (
        <div className="pointer-events-none absolute bottom-4 right-4 z-20 sm:bottom-5 sm:right-6 lg:right-8">
          <Link
            href={`/summary?channelId=${selectedChannelId}&returnTo=${encodeURIComponent(`/zhibojian?channelId=${selectedChannelId}`)}`}
            aria-label="今日总结"
            title="今日总结"
            className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-sky-200/90 bg-white/95 px-2.5 py-2 text-[13px] font-semibold text-sky-800 shadow-[0_12px_28px_-18px_rgba(2,132,199,0.9)] backdrop-blur transition hover:-translate-y-0.5 hover:border-sky-300 hover:bg-sky-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-2"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-sky-50 text-sky-700">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <span className="whitespace-nowrap">今日总结</span>
            <span className="hidden flex-col items-start leading-tight">
              <span>总结今日发言</span>
              <span className="text-[11px] font-medium text-sky-600">单频道深度版</span>
            </span>
          </Link>
        </div>
      )}
    </div>
  );
}
