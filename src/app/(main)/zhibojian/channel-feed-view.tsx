"use client";

import { Fragment } from "react";
import Link from "next/link";
import { ChevronRight, Loader2, MessageSquare, Rss, Search, X } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LinkifiedText } from "@/components/linkified-text";
import { formatRelativeZhCn, formatZhCnDateTime } from "@/lib/format-utils";
import type {
  ChannelBadgeInfo,
  ChannelFeed,
  ChannelFeedMeta,
  ChannelSearchResult,
} from "@/lib/channel-feed-types";

interface ChannelFeedViewProps {
  loading: boolean;
  loadingMore: boolean;
  searchQuery: string;
  searchResults: ChannelSearchResult[];
  searchLoading: boolean;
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

export function ChannelFeedView({
  loading,
  loadingMore,
  searchQuery,
  searchResults,
  searchLoading,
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
  onLoadMore,
}: ChannelFeedViewProps) {
  const trimmedSearchQuery = searchQuery.trim();
  const showSearchPanel = trimmedSearchQuery.length >= 2;

  return (
    <div className="flex-1 flex flex-col min-w-0">
      {/* 移动端顶栏只显示当前频道名作上下文;打开频道列表改由左缘把手负责(见 zhibojian.tsx)。
          没选频道时不显示此栏,避免空栏。 */}
      {selectedMeta && (
        <div className="md:hidden flex items-center gap-2 px-4 py-2 border-b border-gray-200 bg-white">
          <span className="text-sm text-gray-700 truncate font-medium">
            {selectedMeta.name}
          </span>
        </div>
      )}
      <div className="border-b border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-5xl xl:max-w-6xl">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              placeholder="搜索频道消息关键词"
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
                    <span>正在搜索</span>
                  </div>
                ) : searchResults.length > 0 ? (
                  <div className="max-h-[24rem] overflow-y-auto py-1.5">
                    {searchResults.map((item) => {
                      const isPending = searchPendingMessageId === item.messageId;
                      return (
                        <button
                          key={item.messageId}
                          type="button"
                          onClick={() => onSelectSearchResult(item)}
                          disabled={isPending}
                          className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50 disabled:opacity-60"
                        >
                          <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-base">
                            {item.channelIcon || "讯"}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                              <span className="truncate text-sm font-medium text-slate-900">
                                {item.channelName}
                              </span>
                              <span className="flex-shrink-0 text-xs tabular-nums text-gray-400">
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
                  </div>
                ) : (
                  <div className="px-4 py-4 text-sm text-gray-500">
                    未找到匹配内容
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto bg-slate-50/45">
        {loading ? (
          <div className="flex items-center justify-center h-full">
            <Loader2 className="w-8 h-8 animate-spin text-gray-400" />
          </div>
        ) : selectedChannelId && feed && selectedMeta ? (
          <div className="mx-auto w-full max-w-5xl px-4 py-5 sm:px-6 lg:px-8 xl:max-w-6xl">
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
                className="w-full mb-4 rounded-lg"
                onClick={onLoadMore}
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
                    <Card
                      id={`message-${msg.id}`}
                      className={`scroll-mt-28 border-gray-200/85 bg-white/95 p-4 shadow-[0_1px_0_rgba(15,23,42,0.03)] transition-colors hover:border-slate-300 sm:p-5 ${
                        msg.id === activeMessageId ? "border-sky-300 bg-sky-50/70 ring-1 ring-sky-100" : ""
                      }`}
                    >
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
                              className="block font-serif-cn text-[16px] leading-[1.85] text-slate-900"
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
                {sortedBadgeCount > 0 ? (
                  <MessageSquare className="w-8 h-8 text-gray-400" />
                ) : (
                  <Rss className="w-8 h-8 text-gray-400" />
                )}
              </div>
              <h3 className="text-base font-semibold text-gray-900 mb-1.5">
                {sortedBadgeCount > 0
                  ? "选择策略信源，查看最新盯盘线索"
                  : "还没有接入策略信源"}
              </h3>
              <p className="text-sm text-gray-500 mb-5">
                {sortedBadgeCount > 0
                  ? "从左侧列表进入频道，跟踪盘前观点、盘中异动和复盘验证。"
                  : "订阅频道后即可查看最新情报流、OCR 图片解读和链接资料。"}
              </p>
              {sortedBadgeCount === 0 && (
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
  );
}
