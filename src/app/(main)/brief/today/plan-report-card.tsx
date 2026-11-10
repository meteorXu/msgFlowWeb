"use client";

import Link from "next/link";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { LinkifiedText } from "@/components/linkified-text";
import {
  DigestBlock,
  EvidenceTable,
  GOLD,
  NoiseBadge,
  SectionHead,
  TEAL,
  beijingDateTime,
  beijingHm,
  type DigestView,
  type EvidenceRow,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import type { PlanChannelGroup, PlanMessage } from "@/lib/plan-messages";

/**
 * 盘前计划卡片。
 *
 * 版式对齐「盘后复盘」：深青主色 + 金色点缀 + 编号章节
 *   01 计划要点（LLM 汇总）→ 02 频道原文（按频道）→ 03 证据（命中标记）
 */

interface PlanReportCardProps {
  cardId?: string;
  groups: PlanChannelGroup[];
  digest: DigestView | null;
  noiseIds: Set<string>;
  evidenceRows: EvidenceRow[];
  windowLabel: string;
  planCount: number;
  reviewCount: number;
  collapsed: Set<string>;
  onToggle: (channelId: string) => void;
  copiedId: string | null;
  onCopy: (message: PlanMessage) => void;
}

export function PlanReportCard({
  cardId,
  groups,
  digest,
  noiseIds,
  evidenceRows,
  windowLabel,
  planCount,
  reviewCount,
  collapsed,
  onToggle,
  copiedId,
  onCopy,
}: PlanReportCardProps) {
  // 章节编号跟着实际渲染的段落走 —— 没有汇总就不占 01。
  const channelNo = digest ? "02" : "01";
  const evidenceNo = digest ? "03" : "02";
  const shownCount = groups.reduce((n, group) => n + group.messages.length, 0);

  return (
    <article
      id={cardId}
      className="overflow-hidden rounded-xl border border-ink/10 bg-paper shadow-sm"
    >
      {/* 头部 */}
      <header className="px-5 py-6 sm:px-7" style={{ background: TEAL }}>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-white/60">
          盘前计划 · 各频道次日计划
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          明日计划与复盘
        </h1>
        <p className="mt-2 max-w-3xl font-serif-cn text-[13px] leading-6 text-white/80">
          收盘后到次日开盘前，各频道发出来的次日计划与复盘。
          原文呈现，不改写、不摘要 —— 命中的标记词会标出来。
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-white/70">
          <span>窗口 {windowLabel}</span>
          <span>盘前计划 {planCount}</span>
          <span>复盘 {reviewCount}</span>
          {noiseIds.size > 0 && <span>疑似噪音 {noiseIds.size}</span>}
        </div>
      </header>

      <div className="space-y-7 p-5 sm:p-7">
        {/* 01 计划要点 */}
        {digest ? (
          <section>
            <SectionHead
              no="01"
              title="计划要点 · LLM 汇总"
              note={`更新于 ${beijingHm(digest.updatedAt)}`}
            />
            <DigestBlock digest={digest} />
          </section>
        ) : null}

        {/* 02 频道原文 */}
        <section>
          <SectionHead
            no={channelNo}
            title="频道原文 · 各家说了什么"
            note={`${groups.length} 个频道 · 共 ${shownCount} 条`}
          />
          {groups.length === 0 ? (
            <div className="rounded-lg border border-ink/10 bg-paper p-8 text-center text-sm text-ink-mute">
              这个窗口里没有匹配的内容。
              <p className="mt-2 text-xs text-ink-pale">
                窗口 {windowLabel} · 计划通常在收盘后到次日开盘前发布
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => {
                const isCollapsed = collapsed.has(group.channelId);
                const groupPlan = group.messages.filter((m) => m.kind === "plan").length;
                const groupReview = group.messages.length - groupPlan;
                return (
                  <section
                    key={group.channelId}
                    className="overflow-hidden rounded-lg border border-ink/10 bg-paper"
                  >
                    <button
                      type="button"
                      onClick={() => onToggle(group.channelId)}
                      className="flex w-full items-center gap-3 border-b border-ink/10 bg-paper-tint px-4 py-3 text-left transition hover:bg-paper"
                    >
                      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white text-sm ring-1 ring-black/5">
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
                        {group.messages.map((message) => {
                          const isNoise = noiseIds.has(message.id);
                          return (
                            <li
                              key={message.id}
                              className={cn(
                                "group flex gap-3 px-4 py-3 transition hover:bg-paper-tint",
                                isNoise && "opacity-60",
                              )}
                            >
                              <div className="flex w-16 flex-shrink-0 flex-col items-start gap-1 pt-0.5">
                                <span className="font-mono text-[11px] tabular-nums text-ink-pale">
                                  {beijingDateTime(message.createdAt)}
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
                                {isNoise ? <NoiseBadge /> : null}
                              </div>
                              <div className="min-w-0 flex-1">
                                {/* 原封不动 —— 不改写、不摘要 */}
                                <LinkifiedText
                                  text={message.content}
                                  className="font-serif-cn text-[15px] leading-7 text-ink-soft"
                                />
                                {message.matched.length > 0 && (
                                  <p className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] text-ink-pale">
                                    <span>命中</span>
                                    {message.matched.slice(0, 6).map((word) => (
                                      <span
                                        key={word}
                                        className="rounded bg-paper-tint px-1 py-0.5 text-ink-mute"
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
                                  onClick={() => onCopy(message)}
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
                                  href={`/zhibojian?channelId=${group.channelId}&messageId=${message.id}`}
                                  className="text-[11px] text-ink-pale transition hover:text-sky-700"
                                >
                                  在频道里看
                                </Link>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </section>

        {/* 03 证据 */}
        <section>
          <SectionHead
            no={evidenceNo}
            title="证据 · 命中标记"
            note={`共 ${evidenceRows.length} 条 · 原文截断 60 字`}
          />
          <div className="rounded-lg border border-ink/10 bg-paper">
            <EvidenceTable rows={evidenceRows} />
          </div>
        </section>
      </div>

      {/* 页脚 */}
      <footer className="px-5 py-4 sm:px-7" style={{ background: TEAL }}>
        <p className="text-[11px] leading-5 text-white/75">
          <span className="font-medium" style={{ color: GOLD }}>
            本图数据：
          </span>
          各频道原始消息 · 命中标记来自信号识别词表 · 自动整理，仅作盘前参考。
        </p>
        <p className="mt-1.5 text-[10px] leading-5 text-white/55">
          疑似噪音由模型判定并保留原文，仅供参考；本页不构成投资建议。
        </p>
      </footer>
    </article>
  );
}
