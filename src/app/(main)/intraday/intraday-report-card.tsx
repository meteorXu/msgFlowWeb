"use client";

import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, ChevronDown, ChevronRight } from "lucide-react";
import { LinkifiedText } from "@/components/linkified-text";
import {
  DigestBlock,
  EvidenceTimeline,
  GOLD,
  ConfirmedBadge,
  NoiseBadge,
  OverrideBadge,
  OverrideMenu,
  SectionHead,
  TEAL,
  beijingStamp,
  clipText,
  type DigestView,
  type EvidenceRow,
  type OverrideKind,
} from "@/components/report-kit";
import { cn } from "@/lib/utils";
import type { IntradayChannel, IntradaySignal, MovedIntradaySignal } from "@/lib/intraday-signals";

/**
 * 盘中交易卡片。
 *
 * 版式对齐「盘后复盘」：深青主色 + 金色点缀 + 编号章节
 *   01 盘中动作（LLM 汇总）→ 02 交易证据（时间线）→ 03 频道明细（按频道）
 * 买卖沿用 A 股习惯：买入红、卖出绿。
 */

interface IntradayReportCardProps {
  cardId?: string;
  channels: IntradayChannel[];
  digest: DigestView | null;
  /**
   * 汇总的来源说明。
   *
   * 实时那份写「更新于 …」；归档那份要说明是哪一天的收盘归档 ——
   * 不然用户分不清看到的是今天的还是上一场的。
   */
  digestNote?: string | null;
  /**
   * 汇总还没生成时的提示（例如「今日尚未开盘，盘中汇总将在 09:30 首次生成」）。
   *
   * 不在交易时段时这一页是空的，但汇总那一节要说明白什么时候有 ——
   * 不然用户以为功能坏了。
   */
  digestPending?: string | null;
  noiseIds: Set<string>;
  confirmedIds: Set<string>;
  /** 交易证据：按时间线排 */
  evidenceRows: EvidenceRow[];
  /** 被人工改判移出本页的消息（只有管理员拿得到） */
  movedMessages: MovedIntradaySignal[];
  windowLabel: string;
  isToday: boolean;
  buyCount: number;
  sellCount: number;
  totalSignals: number;
  collapsed: Set<string>;
  onToggle: (channelId: string) => void;
  /** 点证据 → 跳到下面频道明细里的那一条 */
  onSelectEvidence: (row: EvidenceRow) => void;
  /** 管理员改判 —— 普通用户这一整块都不渲染 */
  isAdmin: boolean;
  overrideOptions: { kind: OverrideKind; label: string }[];
  pendingOverride: string | null;
  onOverride: (messageId: string, kind: OverrideKind) => void;
  onRevertOverride: (messageId: string) => void;
  /**
   * 导出图只要 LLM 汇总那部分。
   *
   * 证据时间线和频道明细又长又细，生成的分享图没法看 ——
   * 导出时把这两节收起来，只留标题 + 汇总 + 落款。
   */
  exportOnly?: boolean;
}

export function IntradayReportCard({
  cardId,
  channels,
  digest,
  digestNote,
  digestPending,
  noiseIds,
  confirmedIds,
  evidenceRows,
  movedMessages,
  windowLabel,
  isToday,
  buyCount,
  sellCount,
  totalSignals,
  collapsed,
  onToggle,
  onSelectEvidence,
  isAdmin,
  overrideOptions,
  pendingOverride,
  onOverride,
  onRevertOverride,
  exportOnly = false,
}: IntradayReportCardProps) {
  // 章节编号跟着实际渲染的段落走 —— 没有汇总就不占 01。
  const evidenceNo = digest || digestPending ? "02" : "01";
  const channelNo = digest || digestPending ? "03" : "02";
  const shownCount = channels.reduce(
    (n, channel) => n + channel.buys.length + channel.sells.length,
    0,
  );

  const renderSignal = (signal: IntradaySignal) => {
    const isBuy = signal.action === "buy";
    const isNoise = noiseIds.has(signal.id);
    const isConfirmed = confirmedIds.has(signal.id);
    return (
      <li
        key={signal.id}
        data-msg-id={signal.id}
        className={cn(
          // 窄屏：图标+时间 一行 → 正文独占一行 → 改判/原消息 另起一行
          // 宽屏：图标 | 时间 | 正文 | 操作 横排
          "group flex flex-col gap-1 border-l-2 border-transparent px-4 py-2.5 transition hover:bg-paper-tint md:flex-row md:items-start md:gap-3",
          isNoise && "opacity-60",
        )}
      >
        {/* 图标 + 时间 —— 窄屏并成一行，宽屏各自一列 */}
        <span className="flex items-center gap-2 md:contents">
          <span
            className={cn(
              "inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded md:mt-0.5",
              isBuy ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600",
            )}
          >
            {isBuy ? (
              <ArrowUpRight className="h-3.5 w-3.5" />
            ) : (
              <ArrowDownRight className="h-3.5 w-3.5" />
            )}
          </span>
          <span className="font-mono text-[11px] tabular-nums text-ink-pale">
            {signal.timeLabel}
          </span>
        </span>

        {/* 正文 —— 主角：窄屏独占一行、占满宽度 */}
        <span className="w-full min-w-0 md:w-auto md:flex-1">
          <LinkifiedText
            text={signal.content}
            className="font-serif-cn text-[14px] leading-6 text-ink-soft"
          />
          {signal.matched.length > 0 && (
            <span className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-ink-pale">
              {signal.matched.slice(0, 5).map((word) => (
                <span
                  key={word}
                  className={cn(
                    "rounded px-1 py-0.5",
                    isBuy ? "bg-red-50 text-red-600" : "bg-emerald-50 text-emerald-600",
                  )}
                >
                  {word}
                </span>
              ))}
            </span>
          )}
          {isNoise || isConfirmed || signal.override ? (
            <span className="mt-1 flex flex-wrap items-center gap-1">
              {isConfirmed ? <ConfirmedBadge /> : null}
              {isNoise ? <NoiseBadge /> : null}
              {signal.override ? <OverrideBadge kind={signal.override} /> : null}
            </span>
          ) : null}
        </span>

        {/* 改判 / 原消息 —— 窄屏另起一行，不跟正文并排抢宽度 */}
        <span className="flex flex-shrink-0 flex-wrap items-center justify-end gap-2 md:flex-col md:items-end md:gap-1.5 md:self-start">
          {isAdmin ? (
            <OverrideMenu
              messageId={signal.id}
              current={signal.override ?? null}
              options={overrideOptions}
              onSet={onOverride}
              onClear={onRevertOverride}
              disabled={pendingOverride === signal.id}
            />
          ) : null}
          <Link
            href={`/zhibojian?channelId=${signal.channelId}&messageId=${signal.id}`}
            className="text-[11px] text-ink-pale opacity-100 transition hover:text-sky-700 focus:opacity-100 md:opacity-0 md:group-hover:opacity-100"
          >
            原消息
          </Link>
        </span>
      </li>
    );
  };

  return (
    <article
      id={cardId}
      className="overflow-hidden rounded-xl border border-ink/10 bg-paper shadow-sm"
    >
      {/* 头部 */}
      <header className="px-5 py-6 sm:px-7" style={{ background: TEAL }}>
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-white/60">
          盘中交易 · 各频道当日动作
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          当日买卖明细
        </h1>
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-white/70">
          <span>
            {isToday ? "当日时段" : "上一场"} · {windowLabel}
          </span>
          <span>买入 {buyCount}</span>
          <span>卖出 {sellCount}</span>
          <span>合计 {totalSignals}</span>
          {noiseIds.size > 0 && <span>疑似噪音 {noiseIds.size}</span>}
        </div>
      </header>

      <div className="space-y-7 p-5 sm:p-7">
        {/* 01 盘中动作 */}
        {digest ? (
          <section>
            <SectionHead
              no="01"
              title="盘中动作 · LLM 汇总"
              note={digestNote ?? `更新于 ${beijingStamp(digest.updatedAt)}`}
            />
            {/* grouped：一个频道一个序号，同频道的要点合成一段 */}
            <DigestBlock digest={digest} grouped />
          </section>
        ) : digestPending ? (
          <section>
            <SectionHead no="01" title="盘中动作 · LLM 汇总" note="尚未生成" />
            <div className="rounded-lg border border-dashed border-ink/15 bg-paper px-5 py-6 text-center text-[13px] leading-6 text-ink-mute">
              {digestPending}
            </div>
          </section>
        ) : null}

        {/* 导出图只要 01 汇总那节 */}
        {exportOnly ? null : (
        <>
        {/* 02 交易证据 */}
        <section>
          <SectionHead
            no={evidenceNo}
            title="交易证据 · 时间线"
            note={`${evidenceRows.length} 条 · 点一行跳到下面的频道明细`}
          />
          <div className="max-h-[420px] overflow-y-auto rounded-lg border border-ink/10 bg-paper md:max-h-[320px]">
            <EvidenceTimeline
              rows={evidenceRows}
              onSelect={onSelectEvidence}
              emptyText="这个时段里没有匹配的交易信号。"
            />
          </div>

          {/* 管理员：被改判移出本页的消息 —— 撤销改判就能放回来 */}
          {movedMessages.length > 0 ? (
            <div className="mt-4 rounded-lg border border-amber-500/30 bg-amber-50/70 p-4">
              <p className="text-[12px] font-semibold text-amber-900">
                这一段里的计划 / 复盘 · {movedMessages.length} 条
              </p>
              <p className="mt-1 text-[11px] leading-5 text-amber-800/80">
                这些消息不是当场的买卖，所以不在上面的盘中动作里 ——
                但它们确实发在这个时段里，放出来免得看着像丢了。
                {isAdmin ? "被人工改判成噪音的也在里面，撤销改判就放回来。" : ""}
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
                        {message.timeLabel}
                      </span>
                      <span className="text-[11px] text-ink-mute">{message.channelName}</span>
                    </span>
                    {/* 原文：窄屏独占一行 */}
                    <span className="w-full min-w-0 text-[12px] leading-5 text-ink-soft md:w-auto md:flex-1">
                      {clipText(message.content, 80)}
                    </span>
                    {/* 改判入口：只有管理员有 */}
                    <span className="flex items-center justify-end gap-2 md:contents">
                      {message.override ? <OverrideBadge kind={message.override} /> : null}
                      {message.kind ? (
                        <span className="rounded border border-ink/15 bg-paper-tint px-1.5 py-0.5 text-[10px] font-medium text-ink-mute">
                          {message.kind === "plan" ? "盘前计划" : "复盘"}
                        </span>
                      ) : null}
                      {isAdmin ? (
                        <OverrideMenu
                          messageId={message.id}
                          current={message.override}
                          options={overrideOptions}
                          onSet={onOverride}
                          onClear={onRevertOverride}
                          disabled={pendingOverride === message.id}
                        />
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* 03 频道明细 */}
        <section>
          <SectionHead
            no={channelNo}
            title="频道明细 · 谁动了手"
            note={`${channels.length} 个频道 · 共 ${shownCount} 条`}
          />
          {channels.length === 0 ? (
            <div className="rounded-lg border border-ink/10 bg-paper p-8 text-center text-sm text-ink-mute">
              这个时段里没有匹配的交易信号。
              <p className="mt-2 text-xs text-ink-pale">
                {isToday ? "开盘后各频道一动手，这里就会出现。" : "上一场没有识别到买卖动作。"}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {channels.map((channel) => {
                const isCollapsed = collapsed.has(channel.channelId);
                const count = channel.buys.length + channel.sells.length;
                return (
                  <section
                    key={channel.channelId}
                    className="overflow-hidden rounded-lg border border-ink/10 bg-paper"
                  >
                    <button
                      type="button"
                      onClick={() => onToggle(channel.channelId)}
                      className="flex w-full items-center gap-3 border-b border-ink/10 bg-paper-tint px-4 py-3 text-left transition hover:bg-paper"
                    >
                      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-white text-sm ring-1 ring-black/5">
                        {channel.icon || "#"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink">
                          {channel.name}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-mute">
                          {channel.buys.length > 0 && (
                            <span className="rounded bg-red-50 px-1.5 py-0.5 font-medium text-red-700">
                              买入 {channel.buys.length}
                            </span>
                          )}
                          {channel.sells.length > 0 && (
                            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700">
                              卖出 {channel.sells.length}
                            </span>
                          )}
                        </span>
                      </span>
                      <span className="flex-shrink-0 font-mono text-[11px] text-ink-pale">
                        {count} 条
                      </span>
                      {isCollapsed ? (
                        <ChevronRight className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                      ) : (
                        <ChevronDown className="h-4 w-4 flex-shrink-0 text-ink-pale" />
                      )}
                    </button>

                    {!isCollapsed && (
                      <div className="divide-y divide-ink/5">
                        {channel.buys.length > 0 && (
                          <div>
                            <p className="px-4 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-red-600">
                              买入 / 加仓
                            </p>
                            <ul>{channel.buys.map(renderSignal)}</ul>
                          </div>
                        )}
                        {channel.sells.length > 0 && (
                          <div>
                            <p className="px-4 pt-2.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-emerald-600">
                              卖出 / 减仓
                            </p>
                            <ul>{channel.sells.map(renderSignal)}</ul>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
          )}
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
          各频道原始消息 · 命中标记来自信号识别词表 · 自动整理，仅作盘中参考。
        </p>
        <p className="mt-1.5 text-[10px] leading-5 text-white/55">
          疑似噪音由模型判定并保留原文，仅供参考；本页不构成投资建议。
        </p>
      </footer>
    </article>
  );
}
