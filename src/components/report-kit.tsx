"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * 「盘后复盘」页面的视觉语言，拆成可复用的零件。
 *
 * 深青主色 + 金色点缀 + 站内 ink/paper 体系 + 编号章节标题，
 * 盘前计划 / 盘中交易两个页面按同一套版式排版。
 */

export const TEAL = "#0f4c4e";
export const GOLD = "#b08a2e";

/**
 * 管理员人工改判的类别。
 *
 * 与 @/lib/signal-overrides 的 OverrideKind 一致 —— 这里单独声明一份，
 * 是为了让客户端组件不用 import 那个牵扯 prisma 的服务端模块。
 */
export type OverrideKind = "plan" | "review" | "buy" | "sell" | "noise";

export const OVERRIDE_LABELS: Record<OverrideKind, string> = {
  plan: "盘前计划",
  review: "复盘",
  buy: "买入",
  sell: "卖出",
  noise: "噪音",
};

/**
 * LLM 汇总的数据形状。
 *
 * 与 @/lib/channel-digest 的 ChannelDigest 一致 —— 这里单独声明一份，
 * 是为了让客户端组件不用 import 那个牵扯 prisma / llm 的服务端模块。
 */
export interface DigestView {
  kind: "plan" | "intraday";
  updatedAt: string;
  /** 一句话概括 */
  headline: string;
  /** 分条要点 —— 盘前计划里形如「频道名｜要点」，带频道前缀 */
  points: string[];
  /** 判定为「其实不算」的消息 id */
  noiseIds: string[];
  /** 模型判定为「确实是」的那几条 —— 其余是「未复核」 */
  confirmedIds: string[];
  /** 参与汇总的原始条数 */
  sourceCount: number;
  model: string | null;
}

/** 编号章节标题：深青底白字的两位数字。 */
export function SectionHead({
  no,
  title,
  note,
}: {
  no: string;
  title: string;
  note?: string;
}) {
  return (
    // 窄屏：标题一行、备注另起一行 —— 长标题（「交易证据 · 时间线」）不跟备注挤。
    <div className="mb-3 flex flex-col items-start gap-1 md:flex-row md:items-end md:justify-between md:gap-3">
      <h2 className="flex min-w-0 items-baseline gap-2 text-[15px] font-bold text-ink">
        <span
          className="inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[3px] font-mono text-[11px] font-bold text-white"
          style={{ background: TEAL }}
        >
          {no}
        </span>
        <span className="min-w-0">{title}</span>
      </h2>
      {note ? (
        <span className="text-[11px] text-ink-mute md:shrink-0">{note}</span>
      ) : null}
    </div>
  );
}

/** 要点里的频道分隔符（全角竖线）。 */
const CHANNEL_SEP = "｜";

/** 按频道分组后的要点。 */
export interface DigestChannelGroup {
  /** 频道名；没有频道前缀的点归到 null（整体） */
  channel: string | null;
  points: string[];
}

/**
 * 把要点按频道分组。
 *
 * 模型按「频道名｜要点」的格式输出（见 @/lib/channel-digest 的提示词），
 * 这里按第一个「｜」切开 —— 取不到前缀就整条平铺，
 * 老汇总（没有频道前缀）也能正常显示。
 */
export function groupDigestPoints(points: string[]): DigestChannelGroup[] {
  const groups: DigestChannelGroup[] = [];
  const index = new Map<string, DigestChannelGroup>();

  for (const raw of points) {
    const point = (raw ?? "").trim();
    if (!point) continue;
    const at = point.indexOf(CHANNEL_SEP);
    const head = at > 0 ? point.slice(0, at).trim() : "";
    const body = at > 0 ? point.slice(at + 1).trim() : point;
    // 前缀太长说明模型把正文写进了频道名 —— 当成普通要点处理
    const channel = head && head.length <= 24 ? head : null;
    const text = channel ? body : point;
    if (!text) continue;

    const key = channel ?? "";
    let group = index.get(key);
    if (!group) {
      group = { channel, points: [] };
      index.set(key, group);
      groups.push(group);
    }
    group.points.push(text);
  }

  return groups;
}

/**
 * LLM 汇总块：headline + 分条要点。
 *
 * grouped = true 时按「频道名｜要点」的频道前缀分组展示；
 * 模型没给频道前缀就退回平铺。
 */
export function DigestBlock({
  digest,
  grouped = false,
}: {
  digest: DigestView;
  grouped?: boolean;
}) {
  const groups = grouped ? groupDigestPoints(digest.points) : [];
  const channelGroups = groups.filter((group) => group.channel !== null);
  const looseGroups = groups.filter((group) => group.channel === null);
  const useGroups = channelGroups.length > 0;

  return (
    <div className="rounded-lg border border-ink/10 bg-paper-tint p-5">
      {digest.headline ? (
        <h3 className="font-serif-cn text-[15px] font-bold leading-7 text-ink">
          {digest.headline}
        </h3>
      ) : null}

      {useGroups ? (
        <div className="mt-4 space-y-4">
          {channelGroups.map((group) => (
            <div key={group.channel}>
              <p
                className="text-[11px] font-semibold uppercase tracking-[0.16em]"
                style={{ color: TEAL }}
              >
                {group.channel}
              </p>
              <ol className="mt-1.5 space-y-1.5">
                {group.points.map((point, i) => (
                  <li key={i} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
                    <span className="shrink-0 font-mono text-xs text-ink-mute">{i + 1}.</span>
                    <span>{point}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {looseGroups.length > 0 ? (
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ink-mute">
                其他
              </p>
              <ol className="mt-1.5 space-y-1.5">
                {looseGroups.flatMap((group) =>
                  group.points.map((point, i) => (
                    <li key={i} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
                      <span className="shrink-0 font-mono text-xs text-ink-mute">{i + 1}.</span>
                      <span>{point}</span>
                    </li>
                  )),
                )}
              </ol>
            </div>
          ) : null}
        </div>
      ) : digest.points.length > 0 ? (
        <ol className="mt-3 space-y-2">
          {digest.points.map((point, i) => (
            <li key={i} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
              <span className="shrink-0 font-mono text-xs text-ink-mute">{i + 1}.</span>
              <span>{point}</span>
            </li>
          ))}
        </ol>
      ) : null}

      <p className="mt-4 border-t border-ink/5 pt-3 text-[11px] text-ink-pale">
        汇总 {digest.sourceCount} 条原始消息
        {digest.model ? ` · ${digest.model}` : ""}
        {digest.noiseIds.length > 0
          ? ` · 其中 ${digest.noiseIds.length} 条标为疑似噪音`
          : ""}
      </p>
    </div>
  );
}

/**
 * 「疑似噪音」标签。
 *
 * LLM 判定这条其实不算计划/交易，但**不删** —— 原文留着，读者自己判断。
 */
export function NoiseBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded border border-ink/15 bg-paper-tint px-1.5 py-0.5 text-[10px] font-medium text-ink-mute",
        className,
      )}
    >
      疑似噪音
    </span>
  );
}

/** 已复核确认的那几条。 */
export function ConfirmedBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded border border-teal-900/25 bg-teal-900/5 px-1.5 py-0.5 text-[10px] font-medium text-teal-900",
        className,
      )}
    >
      已确认
    </span>
  );
}

/** 「人工改判」标记 —— 这条的分类是管理员定的，不是规则判的。 */
export function OverrideBadge({
  kind,
  className,
}: {
  kind?: OverrideKind | null;
  className?: string;
}) {
  if (!kind) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center whitespace-nowrap rounded border border-amber-500/40 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700",
        className,
      )}
    >
      人工改判 · {OVERRIDE_LABELS[kind]}
    </span>
  );
}

/** 撤销改判在 <select> 里的哨兵值。 */
const CLEAR_OVERRIDE = "__clear__";

/**
 * 管理员的改判入口。
 *
 * 一个原生下拉：选一个类别就是改判，选「撤销改判」就回到规则判定。
 * 只有管理员会拿到这个组件 —— 普通用户根本看不到。
 */
export function OverrideMenu({
  messageId,
  current,
  options,
  onSet,
  onClear,
  disabled,
  className,
}: {
  messageId: string;
  /** 当前的人工改判（没有就是规则判定） */
  current?: OverrideKind | null;
  /** 可选的类别 */
  options: { kind: OverrideKind; label: string }[];
  onSet: (messageId: string, kind: OverrideKind) => void;
  onClear: (messageId: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  const run = async (value: string) => {
    setBusy(true);
    try {
      if (value === CLEAR_OVERRIDE) onClear(messageId);
      else onSet(messageId, value as OverrideKind);
    } finally {
      setBusy(false);
    }
  };

  return (
    <select
      value={current ?? ""}
      disabled={disabled || busy}
      aria-label="改判分类"
      // 证据行整行可点（跳到原消息）—— 下拉里的操作不能冒泡上去，
      // 否则点一下「改判」会顺带把整行跳走。
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onChange={(event) => {
        event.stopPropagation();
        const value = event.target.value;
        if (!value) return;
        void run(value);
      }}
      className={cn(
        "whitespace-nowrap rounded-md border border-ink/15 bg-white px-1.5 py-1 text-[11px] text-ink-mute outline-none transition hover:border-ink/30 focus:border-teal-900 disabled:opacity-50",
        className,
      )}
    >
      <option value="" disabled>
        改判…
      </option>
      {options.map((option) => (
        <option key={option.kind} value={option.kind}>
          {option.label}
        </option>
      ))}
      {current ? <option value={CLEAR_OVERRIDE}>撤销改判</option> : null}
    </select>
  );
}

/** 证据表的一行。 */
export interface EvidenceRow {
  id: string;
  time: string;
  channel: string;
  /** 所属频道 —— 用来跳回原频道 */
  channelId: string;
  /** 命中信号识别时用的词 */
  matched: string[];
  /** 截断后的原文 */
  content: string;
  noise?: boolean;
  /** 模型复核过、判定为确实 */
  confirmed?: boolean;
  /** 管理员的人工改判（没有就是规则判的） */
  override?: OverrideKind | null;
}

/** 原文截断 —— 证据表里只给个头，完整原文去频道里看。 */
export function clipText(text: string, max = 60): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 管理员改判入口要挂在哪几类上。 */
export interface EvidenceOverride {
  /** 可选的类别 */
  options: { kind: OverrideKind; label: string }[];
  onSet: (row: EvidenceRow, kind: OverrideKind) => void;
  onClear: (row: EvidenceRow) => void;
  /** 正在改判的消息 id */
  pendingId?: string | null;
}

/**
 * 证据表：时间 | 频道 | 命中标记 | 原文（截断）。每一行都能跳回原消息。
 *
 * showChannel=false 用于「按频道分组展示」的场景 —— 频道已经在分组标题上了。
 */
export function EvidenceTable({
  rows,
  showChannel = true,
  onCopy,
  copiedId,
  override,
}: {
  rows: EvidenceRow[];
  showChannel?: boolean;
  onCopy?: (row: EvidenceRow) => void;
  copiedId?: string | null;
  override?: EvidenceOverride;
}) {
  const router = useRouter();
  const hasActions = Boolean(onCopy || override);

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-xs text-ink-mute">
        这一页还没有命中任何标记
      </p>
    );
  }
  return (
    // 窄屏：一行一块卡片（时间 + 原文），不再横向滚动；
    // 宽屏：完整表格（时间 | 频道 | 命中标记 | 原文 | 操作）。
    <div className="overflow-x-auto">
      <table className="block w-full text-sm md:table md:min-w-[620px]">
        <thead className="hidden md:table-header-group">
          <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
            <th className="px-4 py-2 font-normal">时间</th>
            {showChannel ? <th className="px-2 py-2 font-normal">频道</th> : null}
            <th className="px-2 py-2 font-normal">命中标记</th>
            <th className="px-4 py-2 font-normal">原文</th>
            {hasActions ? <th className="px-4 py-2 font-normal">操作</th> : null}
          </tr>
        </thead>
        <tbody className="block md:table-row-group">
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={() =>
                router.push(`/zhibojian?channelId=${row.channelId}&messageId=${row.id}`)
              }
              className={cn(
                "block cursor-pointer border-b border-ink/5 px-4 py-3 align-top transition last:border-0 hover:bg-paper-tint md:table-row md:px-0 md:py-0",
                row.noise && "opacity-60",
              )}
            >
              {/* 时间 —— 窄屏是卡片头上一行小字 */}
              <td className="block font-mono text-[11px] tabular-nums text-ink-mute md:table-cell md:whitespace-nowrap md:px-4 md:py-2 md:text-xs">
                {row.time}
              </td>
              {/* 频道 —— 窄屏收起（分组标题上已经有了） */}
              {showChannel ? (
                <td className="hidden md:table-cell md:whitespace-nowrap md:px-2 md:py-2 md:text-xs">
                  <Link
                    href={`/zhibojian?channelId=${row.channelId}`}
                    onClick={(event) => event.stopPropagation()}
                    className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
                  >
                    {row.channel}
                  </Link>
                </td>
              ) : null}
              {/* 命中标记 —— 窄屏收起 */}
              <td className="hidden md:table-cell md:px-2 md:py-2">
                {row.matched.length === 0 ? (
                  <span className="text-xs text-ink-pale">—</span>
                ) : (
                  <span className="flex flex-wrap gap-1">
                    {row.matched.map((word) => (
                      <span
                        key={word}
                        className="rounded bg-paper-tint px-1.5 py-0.5 text-[11px] text-ink-soft"
                      >
                        {word}
                      </span>
                    ))}
                  </span>
                )}
              </td>
              {/* 原文 —— 窄屏的主角：整行占满宽度，正常换行 */}
              <td className="mt-1.5 block break-words text-[13px] leading-6 md:table-cell md:mt-0 md:px-4 md:py-2">
                <Link
                  href={`/zhibojian?channelId=${row.channelId}&messageId=${row.id}`}
                  onClick={(event) => event.stopPropagation()}
                  className="text-ink-soft underline decoration-sky-300 underline-offset-2 hover:text-ink"
                >
                  {row.content}
                </Link>
                <span className="ml-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                  {row.noise ? <NoiseBadge /> : null}
                  {row.confirmed ? <ConfirmedBadge /> : null}
                  {row.override ? <OverrideBadge kind={row.override} /> : null}
                </span>
              </td>
              {/* 操作 —— 窄屏收起 */}
              {hasActions ? (
                <td className="hidden md:table-cell md:whitespace-nowrap md:px-4 md:py-2">
                  <span className="flex items-center gap-1.5">
                    {onCopy ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          onCopy(row);
                        }}
                        className="rounded-md border border-ink/10 bg-white px-2 py-1 text-[11px] text-ink-mute transition hover:border-ink/20 hover:text-ink"
                      >
                        {copiedId === row.id ? "已复制" : "复制"}
                      </button>
                    ) : null}
                    {override ? (
                      <OverrideMenu
                        messageId={row.id}
                        current={row.override ?? null}
                        options={override.options}
                        onSet={(messageId, kind) => override.onSet({ ...row, id: messageId }, kind)}
                        onClear={(messageId) => override.onClear({ ...row, id: messageId })}
                        disabled={override.pendingId === row.id}
                      />
                    ) : null}
                  </span>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 交易证据：按时间线排的证据行（时间 | 频道 | 命中标记 | 原文）。
 *
 * 整行可点 —— 用来跳到下面「频道明细」里那一条。
 */
export function EvidenceTimeline({
  rows,
  onSelect,
  emptyText = "这一页还没有命中任何标记",
}: {
  rows: EvidenceRow[];
  onSelect?: (row: EvidenceRow) => void;
  emptyText?: string;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-6 text-center text-xs text-ink-mute">{emptyText}</p>;
  }
  return (
    <ul className="divide-y divide-ink/5">
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            onClick={() => onSelect?.(row)}
            className={cn(
              // 窄屏：时间/渠道 一行 → 原文独占一行 → 命中标记另起一行
              // 宽屏：时间 | 渠道 | 命中标记 | 原文 | 徽标 横排
              "flex w-full flex-col gap-1 px-4 py-2 text-left transition hover:bg-paper-tint md:flex-row md:items-start md:gap-3",
              row.noise && "opacity-60",
            )}
          >
            {/* 时间 / 渠道 / 徽标 —— 窄屏并成一行，宽屏摊回各自的列 */}
            <span className="flex items-center gap-2 md:contents">
              <span className="order-1 w-12 shrink-0 font-mono text-[11px] tabular-nums text-ink-pale md:pt-0.5">
                {row.time}
              </span>
              <span className="order-2 min-w-0 truncate text-[11px] text-ink-mute md:w-24 md:shrink-0 md:pt-0.5">
                {row.channel}
              </span>
              <span className="order-5 ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1 md:ml-0 md:pt-0.5">
                {row.noise ? <NoiseBadge /> : null}
                {row.confirmed ? <ConfirmedBadge /> : null}
                {row.override ? <OverrideBadge kind={row.override} /> : null}
              </span>
            </span>

            {/* 原文 —— 主角：窄屏独占一行、占满宽度 */}
            <span className="order-2 w-full min-w-0 text-[14px] leading-6 text-ink-soft md:order-4 md:w-auto md:flex-1 md:text-[13px]">
              {row.content}
            </span>

            {/* 命中标记 —— 窄屏收成一行小标签，不跟正文抢宽度 */}
            <span className="order-3 flex flex-wrap gap-1 md:w-24 md:shrink-0 md:pt-0.5">
              {row.matched.slice(0, 3).map((word) => (
                <span
                  key={word}
                  className="rounded bg-paper-tint px-1 py-0.5 text-[11px] text-ink-soft"
                >
                  {word}
                </span>
              ))}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** 北京时间 HH:mm。 */
export function beijingHm(iso: string): string {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
  return bj.slice(11, 16);
}

/**
 * 北京时间 YYYY-MM-DD HH:mm。
 *
 * 汇总的「更新于」要用这个 —— 只写 HH:mm 看不出是哪一天的，
 * 跨天的时候（比如凌晨跑的那次）会认成今天。
 */
export function beijingStamp(iso: string): string {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
  return `${bj.slice(0, 10)} ${bj.slice(11, 16)}`;
}

/** 北京时间 MM/DD HH:mm。 */
export function beijingDateTime(iso: string): string {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
  return `${bj.slice(5, 10).replace("-", "/")} ${bj.slice(11, 16)}`;
}

/** 北京时间 HH:mm:ss。 */
export function beijingClock(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(11, 19);
}
