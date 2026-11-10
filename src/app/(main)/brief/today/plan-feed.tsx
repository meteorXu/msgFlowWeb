"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Filter, RefreshCw, Search } from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import {
  beijingDateTime,
  clipText,
  type DigestView,
  type EvidenceRow,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import type { PlanMessage, PlanMessageResult } from "@/lib/plan-messages";
import { PlanReportCard } from "./plan-report-card";

/**
 * 盘前计划页。
 *
 * 状态全部放在这一层（搜索、筛选、折叠、复制），
 * 卡片只负责排版 —— ShareableCardView 会把卡片渲染两遍
 * （桌面可见版 + 供截图的竖版），状态在外层才不会各走各的。
 */

type KindFilter = "all" | "plan" | "review";

interface PlanFeedProps {
  result: PlanMessageResult;
  digest: DigestView | null;
}

export function PlanFeed({ result, digest }: PlanFeedProps) {
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const noiseIds = useMemo(() => new Set(digest?.noiseIds ?? []), [digest]);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return result.groups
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
  }, [result.groups, keyword, kind]);

  /** 证据区：这一页所有消息的命中标记。 */
  const evidenceRows = useMemo<EvidenceRow[]>(() => {
    const rows: EvidenceRow[] = [];
    for (const group of filtered) {
      for (const message of group.messages) {
        rows.push({
          id: message.id,
          time: beijingDateTime(message.createdAt),
          channel: group.name,
          channelId: group.channelId,
          matched: message.matched,
          content: clipText(message.content, 60),
          noise: noiseIds.has(message.id),
        });
      }
    }
    return rows;
  }, [filtered, noiseIds]);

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

  const windowLabel = `${beijingDateTime(result.windowStart)} → ${beijingDateTime(result.windowEnd)}`;
  const shareDate = beijingDateTime(result.windowEnd).slice(0, 5);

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
              className="w-full rounded-lg border border-ink/10 bg-white py-2 pl-8 pr-3 text-sm text-ink outline-none transition focus:border-teal-900 focus:ring-2 focus:ring-teal-900/10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-ink/10 bg-white p-0.5">
              <Filter className="ml-1.5 h-3.5 w-3.5 text-ink-pale" />
              {(
                [
                  ["all", `全部 ${result.total}`],
                  ["plan", `盘前计划 ${result.planCount}`],
                  ["review", `复盘 ${result.reviewCount}`],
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
        <p className="mt-2 px-0.5 text-[11px] text-ink-pale">
          这一页每天只变几次，汇总每小时更新一次 —— 没有自动刷新，需要时点「刷新」。
        </p>
      </div>

      <ShareableCardView
        renderCard={({ cardId }) => (
          <PlanReportCard
            cardId={cardId}
            groups={filtered}
            digest={digest}
            noiseIds={noiseIds}
            evidenceRows={evidenceRows}
            windowLabel={windowLabel}
            planCount={result.planCount}
            reviewCount={result.reviewCount}
            collapsed={collapsed}
            onToggle={toggle}
            copiedId={copiedId}
            onCopy={copy}
          />
        )}
        shareFilename={`${shareDate}-盘前计划.png`}
      />
    </div>
  );
}
