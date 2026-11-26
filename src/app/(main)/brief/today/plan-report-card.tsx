"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import {
  DigestBlock,
  EvidenceTable,
  GOLD,
  OverrideBadge,
  OverrideMenu,
  SectionHead,
  TEAL,
  beijingDateTime,
  beijingStamp,
  clipText,
  type DigestView,
  type EvidenceOverride,
  type EvidenceRow,
  type OverrideKind,
} from "@/components/report-kit";
import type { MovedPlanMessage, PlanChannelGroup } from "@/lib/plan-messages";

/**
 * 盘前计划卡片。
 *
 * 版式对齐「盘后复盘」：深青主色 + 金色点缀 + 编号章节
 *   01 计划要点（LLM 汇总，按频道）→ 02 证据（按频道的命中标记与原文）
 *
 * 原文不再单独占一节 —— 它就在证据区里，点一行能跳回原消息。
 */

interface PlanReportCardProps {
  cardId?: string;
  groups: PlanChannelGroup[];
  digest: DigestView | null;
  /**
   * 汇总还没生成时的提示（例如「盘前计划汇预计在 00:00 更新」）。
   *
   * 收盘后页面就切到下一场了，而下一场的汇总要到凌晨才跑出来 ——
   * 这段时间不能白着一块，得说清楚什么时候有。
   */
  digestPending?: string | null;
  noiseIds: Set<string>;
  confirmedIds: Set<string>;
  /** 被人工改判移出本页的消息（只有管理员拿得到） */
  movedMessages: MovedPlanMessage[];
  windowLabel: string;
  planCount: number;
  reviewCount: number;
  collapsed: Set<string>;
  onToggle: (channelId: string) => void;
  copiedId: string | null;
  onCopyRow: (row: EvidenceRow) => void;
  /** 管理员改判 —— 普通用户这一整块都不渲染 */
  isAdmin: boolean;
  overrideOptions: { kind: OverrideKind; label: string }[];
  pendingOverride: string | null;
  onOverride: (messageId: string, kind: OverrideKind) => void;
  onRevertOverride: (messageId: string) => void;
  /**
   * 导出图只要 LLM 汇总那部分。
   *
   * 证据区（每个频道的原文）太长，生成的分享图没法看 ——
   * 导出时把证据那节收起来，只留标题 + 汇总 + 落款。
   */
  exportOnly?: boolean;
}

export function PlanReportCard({
  cardId,
  groups,
  digest,
  digestPending,
  noiseIds,
  confirmedIds,
  movedMessages,
  windowLabel,
  planCount,
  reviewCount,
  collapsed,
  onToggle,
  copiedId,
  onCopyRow,
  isAdmin,
  overrideOptions,
  pendingOverride,
  onOverride,
  onRevertOverride,
  exportOnly = false,
}: PlanReportCardProps) {
  // 章节编号跟着实际渲染的段落走 —— 没有汇总就不占 01。
  const evidenceNo = digest || digestPending ? "02" : "01";
  const shownCount = groups.reduce((n, group) => n + group.messages.length, 0);

  /** 这一组的消息 → 证据行（原文截断 60 字，点开跳回原消息）。 */
  const rowsOf = (group: PlanChannelGroup): EvidenceRow[] =>
    group.messages.map((message) => ({
      id: message.id,
      time: beijingDateTime(message.createdAt),
      channel: group.name,
      channelId: group.channelId,
      matched: message.matched,
      content: clipText(message.content, 60),
      noise: noiseIds.has(message.id),
      confirmed: confirmedIds.has(message.id),
      override: message.override ?? null,
    }));

  const override: EvidenceOverride | undefined = isAdmin
    ? {
        options: overrideOptions,
        onSet: (row, kind) => onOverride(row.id, kind),
        onClear: (row) => onRevertOverride(row.id),
        pendingId: pendingOverride,
      }
    : undefined;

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
              note={`更新于 ${beijingStamp(digest.updatedAt)}`}
            />
            <DigestBlock digest={digest} grouped />
          </section>
        ) : digestPending ? (
          <section>
            <SectionHead no="01" title="计划要点 · LLM 汇总" note="尚未生成" />
            <div className="rounded-lg border border-dashed border-ink/15 bg-paper px-5 py-6 text-center text-[13px] leading-6 text-ink-mute">
              {digestPending}
            </div>
          </section>
        ) : null}

        {/* 导出图只要 01 汇总那节 */}
        {exportOnly ? null : (
        <>
        {/* 02 证据 */}
        <section>
          <SectionHead
            no={evidenceNo}
            title="证据 · 命中标记与原文"
            note={`${groups.length} 个频道 · 共 ${shownCount} 条 · 原文截断 60 字`}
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
                      <EvidenceTable
                        rows={rowsOf(group)}
                        showChannel={false}
                        onCopy={onCopyRow}
                        copiedId={copiedId}
                        override={override}
                      />
                    )}
                  </section>
                );
              })}
            </div>
          )}

          {/* 管理员：被改判移出本页的消息 —— 撤销改判就能放回来 */}
          {isAdmin && movedMessages.length > 0 ? (
            <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-50/70 p-4">
              <p className="text-[12px] font-semibold text-amber-900">
                非计划内容（含人工改判） · {movedMessages.length} 条
              </p>
              <p className="mt-1 text-[11px] leading-5 text-amber-800/80">
                这些消息不属于盘前计划（买卖、噪音、个人经验等）—— 撤销改判或改回「盘前计划」就放回来。
              </p>
              <ul className="mt-3 space-y-2">
                {movedMessages.map((message) => (
                  <li
                    key={message.id}
                    className="flex flex-col gap-1 rounded-md bg-white/80 px-3 py-2 md:flex-row md:flex-wrap md:items-center md:gap-2"
                  >
                    {/* 时间 + 频道：窄屏一行，宽屏各自一列 */}
                    <span className="flex items-center gap-2 md:contents">
                      <span className="font-mono text-[11px] tabular-nums text-ink-pale">
                        {beijingDateTime(message.createdAt)}
                      </span>
                      <span className="text-[11px] text-ink-mute">{message.channelName}</span>
                    </span>
                    {/* 原文：窄屏独占一行 */}
                    <span className="w-full min-w-0 text-[12px] leading-5 text-ink-soft md:w-auto md:flex-1">
                      {clipText(message.content, 80)}
                    </span>
                    {/* 改判入口：窄屏行尾，宽屏右端 */}
                    <span className="flex items-center justify-end gap-2 md:contents">
                      <OverrideBadge kind={message.override} />
                      <OverrideMenu
                        messageId={message.id}
                        current={message.override}
                        options={overrideOptions}
                        onSet={onOverride}
                        onClear={onRevertOverride}
                        disabled={pendingOverride === message.id}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
        </>
      )}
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
