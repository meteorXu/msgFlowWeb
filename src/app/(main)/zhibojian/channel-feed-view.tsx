"use client";

import { Fragment } from "react";
import Link from "next/link";
import { ChevronRight, Loader2, Menu, MessageSquare, Rss } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { LinkifiedText } from "@/components/linkified-text";
import { formatRelativeZhCn, formatZhCnDateTime } from "@/lib/format-utils";
import type { ChannelBadgeInfo, ChannelFeed, ChannelFeedMeta } from "@/lib/channel-feed-types";

interface ChannelFeedViewProps {
  loading: boolean;
  loadingMore: boolean;
  selectedChannelId: string | null;
  selectedBadge: ChannelBadgeInfo | null | undefined;
  selectedMeta: ChannelFeedMeta | null;
  feed: ChannelFeed | null;
  displayMessages: ChannelFeed["messages"];
  readSnapshot: string | null;
  totalUnread: number;
  sortedBadgeCount: number;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  messagesEndRef: React.RefObject<HTMLDivElement | null>;
  onOpenSidebar: () => void;
  onLoadMore: () => void;
}

export function ChannelFeedView({
  loading,
  loadingMore,
  selectedChannelId,
  selectedBadge,
  selectedMeta,
  feed,
  displayMessages,
  readSnapshot,
  totalUnread,
  sortedBadgeCount,
  scrollContainerRef,
  messagesEndRef,
  onOpenSidebar,
  onLoadMore,
}: ChannelFeedViewProps) {
  return (
    <div className="flex-1 flex flex-col min-w-0">
      <div className="md:hidden flex items-center gap-2 px-4 py-2 border-b border-gray-200 bg-white">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onOpenSidebar}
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
