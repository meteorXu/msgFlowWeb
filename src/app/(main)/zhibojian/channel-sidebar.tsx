"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronRight, Clock, MessageSquare, Rss, Search, Star, X } from "lucide-react";
import { formatRelativeZhCn } from "@/lib/format-utils";
import { ChannelNameSearch } from "@/components/channel-name-search";
import { createChannelNameMatcher } from "@/lib/channel-name-filter";
import type { ChannelBadgeInfo } from "@/lib/channel-feed-types";

interface ChannelSidebarProps {
  isOpen: boolean;
  badges: ChannelBadgeInfo[];
  selectedChannelId: string | null;
  pendingStars: Set<string>;
  onClose: () => void;
  onSelect: (id: string) => void;
  onToggleStar: (id: string, starred: boolean, e: React.MouseEvent) => void;
}

export function ChannelSidebar({
  isOpen,
  badges,
  selectedChannelId,
  pendingStars,
  onClose,
  onSelect,
  onToggleStar,
}: ChannelSidebarProps) {
  const [query, setQuery] = useState("");
  const matchName = useMemo(() => createChannelNameMatcher(query), [query]);
  const visibleBadges = useMemo(
    () => badges.filter((b) => matchName(b.channelName, b.investmentStyle)),
    [badges, matchName],
  );
  const starred = visibleBadges.filter((b) => b.isStarred);
  const others = visibleBadges.filter((b) => !b.isStarred);
  const unreadCount = visibleBadges.filter((b) => b.hasUnread).length;
  const isFiltering = query.trim().length > 0;

  return (
    <aside
      className={`fixed inset-y-16 left-0 z-30 w-80 bg-white border-r border-gray-200 overflow-y-auto transform transition-transform duration-200 md:static md:translate-x-0 md:inset-y-auto md:flex md:flex-col ${
        isOpen ? "translate-x-0" : "-translate-x-full"
      }`}
    >
      <div className="flex-shrink-0 px-5 pt-5 pb-3 border-b border-gray-100">
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-[15px] font-semibold text-slate-900 flex items-center gap-2">
            <Rss className="w-4 h-4 text-sky-600" />
            实时文字消息推送
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="md:hidden p-1 rounded text-gray-500 hover:bg-gray-100"
            aria-label="关闭侧栏"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex items-center gap-3 text-xs text-gray-500">
          <span>
            <span className="font-semibold text-gray-900 tabular-nums">
              {isFiltering ? `${visibleBadges.length}/${badges.length}` : badges.length}
            </span>{" "}
            个频道
          </span>
          {unreadCount > 0 && (
            <>
              <span className="w-1 h-1 rounded-full bg-gray-300" />
              <span className="inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                <span className="font-semibold text-red-600 tabular-nums">
                  {unreadCount}
                </span>{" "}
                条未读
              </span>
            </>
          )}
        </div>
        <ChannelNameSearch
          value={query}
          onChange={setQuery}
          placeholder="搜索频道"
          className="mt-3"
        />
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {badges.length === 0 ? (
          <div className="text-center py-12 px-4">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <MessageSquare className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-sm font-medium text-slate-900 mb-1">
              还没有订阅频道
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              订阅频道后即可查看最新消息
            </p>
            <Link
              href="/channels"
              onClick={onClose}
              className="inline-flex items-center gap-1 text-sm text-sky-600 hover:text-sky-700 font-medium"
            >
              去订阅
              <ChevronRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        ) : visibleBadges.length === 0 ? (
          <div className="text-center py-12 px-4">
            <div className="w-14 h-14 bg-gray-100 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Search className="w-7 h-7 text-gray-400" />
            </div>
            <h3 className="text-sm font-medium text-slate-900 mb-1">
              没有匹配的频道
            </h3>
            <p className="text-xs text-gray-500 mb-4">
              没有找到包含「{query.trim()}」的频道
            </p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="inline-flex items-center gap-1 text-sm text-sky-600 hover:text-sky-700 font-medium"
            >
              清空搜索
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {starred.length > 0 && (
              <SidebarGroup label="常用" count={starred.length} showCount>
                <ul className="space-y-0.5">
                  {starred.map((badge) => (
                    <SidebarRow
                      key={badge.channelId}
                      badge={badge}
                      isActive={selectedChannelId === badge.channelId}
                      isPending={pendingStars.has(badge.channelId)}
                      onSelect={onSelect}
                      onToggleStar={onToggleStar}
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
                      onSelect={onSelect}
                      onToggleStar={onToggleStar}
                    />
                  ))}
                </ul>
              </SidebarGroup>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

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
  badge: ChannelBadgeInfo;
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
            <div className="flex items-center gap-2">
              <span
                className={`block truncate text-sm ${
                  isActive ? "font-semibold" : "font-medium"
                }`}
              >
                {badge.channelName}
              </span>
              {badge.investmentStyle && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-sky-50 text-sky-700 border border-sky-200 flex-shrink-0">
                  {badge.investmentStyle}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 mt-0.5 text-[11px] text-gray-400 tabular-nums">
              {badge.lastMessageAt ? (
                <>
                  <Clock className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">
                    {formatRelativeZhCn(badge.lastMessageAt)}
                  </span>
                </>
              ) : (
                <span>暂无更新</span>
              )}
            </div>
          </div>
        </button>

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
