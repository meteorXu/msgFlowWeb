"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  CheckCircle2,
  Copy,
  Filter,
  RefreshCw,
  Search,
} from "lucide-react";
import { ShareableCardView } from "@/components/shareable-card-view";
import {
  beijingDateTime,
  type DigestView,
  type EvidenceRow,
  type OverrideKind,
  type OverrideTargetChoicePayload,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import type { PlanMessageResult } from "@/lib/plan-messages";
import { PlanReportCard } from "./plan-report-card";

/**
 * 盘前计划页。
 *
 * 状态全部放在这一层（搜索、筛选、折叠、复制、改判），
 * 卡片只负责排版 —— ShareableCardView 会把卡片渲染两遍
 * （桌面可见版 + 供截图的竖版），状态在外层才不会各走各的。
 */

type KindFilter = "all" | "plan" | "review";

interface PlanFeedProps {
  result: PlanMessageResult;
  digest: DigestView | null;
  /** 汇总还没生成时的提示（例如「盘前计划汇预计在 00:00 更新」） */
  digestPending?: string | null;
  /** 管理员才能改判分类 —— 普通用户连入口都看不到 */
  isAdmin: boolean;
}

/** 改判下拉里的类别。盘前计划这一页以「计划/复盘」为主。 */
const OVERRIDE_OPTIONS: { kind: OverrideKind; label: string }[] = [
  { kind: "plan", label: "盘前计划" },
  { kind: "review", label: "复盘" },
  { kind: "experience", label: "个人经验" },
  { kind: "watch", label: "关注" },
  { kind: "position", label: "仓位" },
  { kind: "board", label: "板异动" },
  { kind: "research", label: "研报" },
  { kind: "buy", label: "买入" },
  { kind: "sell", label: "卖出" },
  { kind: "noise", label: "噪音" },
];

export function PlanFeed({
  result,
  digest,
  digestPending,
  isAdmin,
}: PlanFeedProps) {
  const router = useRouter();
  const [keyword, setKeyword] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  /** 正在改判的消息 id */
  const [pendingOverride, setPendingOverride] = useState<string | null>(null);
  const [overrideError, setOverrideError] = useState<string | null>(null);

  const noiseIds = useMemo(() => new Set(digest?.noiseIds ?? []), [digest]);
  const confirmedIds = useMemo(() => new Set(digest?.confirmedIds ?? []), [digest]);
  const [onlyConfirmed, setOnlyConfirmed] = useState(false);

  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    return result.groups
      .map((group) => ({
        ...group,
        messages: group.messages.filter((message) => {
          if (kind !== "all" && message.kind !== kind) return false;
          if (onlyConfirmed && !confirmedIds.has(message.id)) return false;
          if (!needle) return true;
          return (
            group.name.toLowerCase().includes(needle) ||
            message.content.toLowerCase().includes(needle) ||
            message.matched.some((word) => word.toLowerCase().includes(needle))
          );
        }),
      }))
      .filter((group) => group.messages.length > 0);
  }, [result.groups, keyword, kind, onlyConfirmed, confirmedIds]);

  /** 原文全文 —— 复制单条时按 id 找原文（证据表里显示的是截断版）。 */
  const contentById = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of result.groups) {
      for (const message of group.messages) map.set(message.id, message.content);
    }
    for (const message of result.movedMessages ?? []) {
      map.set(message.id, message.content);
    }
    return map;
  }, [result.groups, result.movedMessages]);

  const toggle = (channelId: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  /** 证据表里点「复制」—— 复制的是原文全文，不是表格里截断的那一截。 */
  const copyRow = async (row: EvidenceRow) => {
    const text = contentById.get(row.id) ?? row.content;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(row.id);
      setTimeout(() => setCopiedId((prev) => (prev === row.id ? null : prev)), 1600);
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

  /** 管理员改判一条消息的分类。 */
  const applyOverride = async (
    messageId: string,
    nextKind: OverrideKind,
    targets?: OverrideTargetChoicePayload,
  ) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch("/api/channel/signal-overrides", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId, kind: nextKind, ...targets }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `改判失败（${res.status}）`);
      }
      // 分类变了，列表要重新算 —— 让服务端重跑一次
      router.refresh();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "改判失败");
    } finally {
      setPendingOverride(null);
    }
  };

  /** 撤销改判，回到规则判定。 */
  const revertOverride = async (messageId: string) => {
    setPendingOverride(messageId);
    setOverrideError(null);
    try {
      const res = await fetch(
        `/api/channel/signal-overrides?messageId=${encodeURIComponent(messageId)}`,
        { method: "DELETE" },
      );
      if (!res.ok) throw new Error(`撤销失败（${res.status}）`);
      router.refresh();
    } catch (error) {
      setOverrideError(error instanceof Error ? error.message : "撤销失败");
    } finally {
      setPendingOverride(null);
    }
  };

  const windowLabel = `${beijingDateTime(result.windowStart)} → ${beijingDateTime(result.windowEnd)}`;
  const shareDate = beijingDateTime(result.windowEnd).slice(0, 5);

  return (
    <div className="space-y-4">
      <ShareableCardView
        renderCard={({ cardId }) => (
          <PlanReportCard
            cardId={cardId}
            groups={filtered}
            digest={digest}
            digestPending={digestPending}
            noiseIds={noiseIds}
            confirmedIds={confirmedIds}
            movedMessages={result.movedMessages ?? []}
            windowLabel={windowLabel}
            planCount={result.planCount}
            reviewCount={result.reviewCount}
            collapsed={collapsed}
            onToggle={toggle}
            copiedId={copiedId}
            onCopyRow={copyRow}
            isAdmin={isAdmin}
            overrideOptions={OVERRIDE_OPTIONS}
            pendingOverride={pendingOverride}
            onOverride={applyOverride}
            onRevertOverride={revertOverride}
          />
        )}
        shareFilename={`${shareDate}-盘前计划.png`}
        renderExportCard={({ cardId }) => (
          <PlanReportCard
            cardId={cardId}
            groups={filtered}
            digest={digest}
            digestPending={digestPending}
            noiseIds={noiseIds}
            confirmedIds={confirmedIds}
            movedMessages={[]}
            windowLabel={windowLabel}
            planCount={result.planCount}
            reviewCount={result.reviewCount}
            collapsed={collapsed}
            onToggle={toggle}
            copiedId={copiedId}
            onCopyRow={copyRow}
            isAdmin={isAdmin}
            overrideOptions={OVERRIDE_OPTIONS}
            pendingOverride={pendingOverride}
            onOverride={applyOverride}
            onRevertOverride={revertOverride}
            exportOnly
          />
        )}
      />

      {/* 工具条整块挪到主要内容下方 —— 搜索仍在这个框框里 */}
      <div className="rounded-lg border border-ink/10 bg-paper px-3 py-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-pale" />
            <input
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
              placeholder="搜频道名或内容…"
              className="w-full rounded-md border border-ink/10 bg-paper-tint py-2 pl-8 pr-3 text-sm text-ink outline-none transition placeholder:text-ink-pale focus:border-teal-900 focus:ring-2 focus:ring-teal-900/10"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-ink/10 bg-paper-tint p-0.5">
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
              onClick={() => setOnlyConfirmed((prev) => !prev)}
              disabled={confirmedIds.size === 0}
              title={
                confirmedIds.size === 0
                  ? "还没有模型复核结果"
                  : "只显示模型判定为确实的那几条"
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition disabled:opacity-40",
                onlyConfirmed
                  ? "border-teal-900 bg-teal-900 text-paper"
                  : "border-ink/10 bg-paper-tint text-ink-mute hover:border-ink/20 hover:text-ink",
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              只看已确认
              {confirmedIds.size > 0 ? (
                <span className="font-mono text-[10px] opacity-80">{confirmedIds.size}</span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={copyAll}
              disabled={filtered.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-ink/10 bg-paper-tint px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:bg-paper hover:text-ink disabled:opacity-50"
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
              className="inline-flex items-center gap-1.5 rounded-md border border-ink/10 bg-paper-tint px-2.5 py-2 text-xs font-medium text-ink-mute transition hover:border-ink/20 hover:bg-paper hover:text-ink disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              刷新
            </button>
          </div>
        </div>
        {overrideError ? (
          <p className="mt-2 px-0.5 text-[11px] text-red-600">{overrideError}</p>
        ) : null}
      </div>

    </div>
  );
}
