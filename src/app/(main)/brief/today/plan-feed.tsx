"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Filter,
  RefreshCw,
  Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { PlanChannelGroup, PlanMessage } from "@/lib/plan-messages";

type KindFilter = "all" | "plan" | "review";

interface PlanFeedProps {
  groups: PlanChannelGroup[];
  windowStart: string;
  windowEnd: string;
  planCount: number;
  reviewCount: number;
  total: number;
}

function formatTime(iso: string): string {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
  return `${bj.slice(5, 10).replace("-", "/")} ${bj.slice(11, 16)}`;
}

export function PlanFeed({
  groups,
  windowStart,
  windowEnd,
  planCount,
  reviewCount,
  total,
}: PlanFeedProps) {
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return groups
      .map((group) => ({
        ...group,
        messages: group.messages.filter((message) => {
          if (kind !== "all" && message.kind !== kind) return false;
          if (!needle) return true;
          return (
            group.name.toLowerCase().includes(needle) ||
            message.content.toLowerCase().includes(needle) ||
            message.matched.some((word) => word.toLowerCase().includes(needle))
          );
        }),
      }))
      .filter((group) => group.messages.length > 0);
  }, [groups, keyword, kind]);

  const toggle = (channelId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  const copy = async (message: PlanMessage) => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      setTimeout(() => setCopiedId((prev) => (prev === message.id ? null : prev)), 1600);
    } catch {
      setCopiedId(null);
    }
  };

  /** 复制当前筛选出来的全部内容，按频道分段 —— 原来这页是「复制到微信」的。 */
  const copyAll = async () => {
    const text = filtered
      .map((group) =>
        [`【${group.name}】`, ...group.messages.map((message) => message.content)].join("\n"),
      )
      .join("\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    } catch {
      setCopiedAll(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      window.location.reload();
    } finally {
      setRefreshing(false);
    }
  };

  const windowLabel = `${formatTime(windowStart)} → ${formatTime(windowEnd)}`;

  return (
    <div className="space-y-4">
      {/* 工具条 */}
      <div className="rounded-xl border border-ink/10 bg-paper p-3 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-pale" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜频道名或内容…"
              className="w-full rounded-lg border border-ink/10 bg-white py-2 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-sky-400 focus:ring-2 focus:ring-sky-100"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-ink/10 bg-white p-0.5">
              <Filter className="ml-1.5 h-3.5 w-3.5 text-ink-pale" />
              {(
                [
                  ["all", `全部 ${total}`],
                  ["plan", `盘前计划 ${planCount}`],
                  ["review", `复盘 ${reviewCount}`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setKind(value)}
                  className={cn(
                    "rounded-md px-2.5 py-1.5 text-xs font-medium transition",
                    kind === value
                      ? "bg-ink text-paper"
                      : "text-ink-mute hover:bg-paper-tint hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={copyAll}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-white px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:text-ink disabled:opacity-50"
            >
              {copiedAll ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制全部
                </>
              )}
            </button>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-ink/10 bg-white px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              刷新
            </button>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-ink/10 bg-paper p-10 text-center text-sm text-ink-mute">
          这个窗口里没有匹配的内容。
          <p className="mt-2 text-xs text-ink-pale">
            窗口 {windowLabel} · 计划通常在收盘后到次日开盘前发布
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((group) => {
            const isCollapsed = collapsed.has(group.channelId);
            const groupPlan = group.messages.filter((m) => m.kind === "plan").length;
            const groupReview = group.messages.length - groupPlan;
            return (
              <section
                key={group.channelId}
                className="overflow-hidden rounded-xl border border-ink/10 bg-paper shadow-sm"
              >
                <button
                  type="button"
                  onClick={() => toggle(group.channelId)}
                  className="flex w-full items-center gap-3 border-b border-ink/10 bg-paper-tint px-4 py-3 text-left transition hover:bg-slate-50"
                >
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-sky-50 text-sm">
                    {group.icon || "#"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-ink">
                      {group.name}
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-mute">
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                        盘前计划 {groupPlan}
                      </span>
                      {groupReview > 0 && (
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
                          复盘 {groupReview}
                        </span>
                      )}
                    </span>
                  </span>
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                  ) : (
                    <ChevronDown className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                  )}
                </button>

                {!isCollapsed && (
                  <ul className="divide-y divide-ink/5">
                    {group.messages.map((message) => (
                      <li
                        key={message.id}
                        className="group flex gap-3 px-4 py-3 transition hover:bg-slate-50/60"
                      >
                        <div className="flex w-16 flex-shrink-0 flex-col items-start gap-1 pt-0.5">
                          <span className="font-mono text-[11px] tabular-nums text-ink-pale">
                            {formatTime(message.createdAt)}
                          </span>
                          <span
                            className={cn(
                              "rounded px-1.5 py-0.5 text-[10px] font-medium",
                              message.kind === "plan"
                                ? "bg-indigo-50 text-indigo-700"
                                : "bg-slate-100 text-slate-600",
                            )}
                          >
                            {message.kind === "plan" ? "盘前计划" : "复盘"}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1">
                          {/* 原封不动 —— 不改写、不摘要 */}
                          <p className="whitespace-pre-wrap break-words font-serif-cn text-[15px] leading-7 text-slate-700">
                            {message.content}
                          </p>
                          {message.matched.length > 0 && (
                            <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-pale">
                              <span>命中</span>
                              {message.matched.slice(0, 6).map((word) => (
                                <span
                                  key={word}
                                  className="rounded bg-slate-100 px-1 py-0.5 text-slate-500"
                                >
                                  {word}
                                </span>
                              ))}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-shrink-0 flex-col items-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => copy(message)}
                            title="复制原文"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-ink/10 bg-white px-2 text-[11px] text-ink-mute opacity-0 transition hover:border-ink/20 hover:text-ink focus:opacity-100 group-hover:opacity-100"
                          >
                            {copiedId === message.id ? (
                              <>
                                <Check className="h-3 w-3" />
                                已复制
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                复制
                              </>
                            )}
                          </button>
                          <Link
                            href={`/zhibojian?channel=${group.channelId}&message=${message.id}`}
                            className="text-[11px] text-ink-pale transition hover:text-sky-700"
                          >
                            在频道里看
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
