"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { buildDigestEntries } from "@/lib/digest-points";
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
export type OverrideKind =
  | "plan"
  | "review"
  | "buy"
  | "sell"
  | "watch"
  | "position"
  | "board"
  | "research"
  | "experience"
  | "noise";

export const OVERRIDE_LABELS: Record<OverrideKind, string> = {
  plan: "盘前计划",
  review: "复盘",
  buy: "买入",
  sell: "卖出",
  watch: "关注",
  position: "仓位",
  board: "板异动",
  research: "研报",
  experience: "个人经验",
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
  /** 参与汇总的原始条数；旧记录缺失时为 null（未统计） */
  sourceCount: number | null;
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

/**
 * LLM 汇总块：headline + 分条要点。
 *
 * grouped = true 时按「频道名｜要点」的频道前缀归并，
 * **一个频道一个序号** —— 该频道的要点合并成一段，
 * 不再是「1. 盘面说｜… 2. 盘面说｜…」这种一拆几的排法。
 * 模型没给频道前缀就退回平铺。
 */
export function DigestBlock({
  digest,
  grouped = false,
}: {
  digest: DigestView;
  grouped?: boolean;
}) {
  const entries = grouped ? buildDigestEntries(digest.points) : [];
  // 全是整体性结论（没有频道前缀）的时候别硬套频道名
  const useEntries = entries.some((entry) => entry.channel !== null);

  return (
    <div className="border-y border-ink/10 py-5">
      {digest.headline ? (
        <h3 className="font-serif-cn text-[15px] font-bold leading-7 text-ink">
          {digest.headline}
        </h3>
      ) : null}

      {useEntries ? (
        <ol className="mt-4 space-y-2">
          {entries.map((entry, i) => (
            <li key={`${entry.channel ?? "all"}-${i}`} className="flex gap-2 text-[13px] leading-6 text-ink-soft">
              <span className="shrink-0 pt-0.5 font-mono text-xs text-ink-mute">{i + 1}.</span>
              <span className="min-w-0">
                <span className="font-semibold" style={{ color: TEAL }}>
                  {entry.channel ?? "整体"}
                </span>
                <span className="mx-1.5 text-ink-pale">·</span>
                <span>{entry.text}</span>
              </span>
            </li>
          ))}
        </ol>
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
        {digest.sourceCount === null ? "汇总来源未统计" : "汇总 " + digest.sourceCount + " 条原始消息"}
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
export interface OverrideTargetChoicePayload {
  sourceHash: string;
  targets: Array<{ start: number; end: number; code: string }>;
}

interface AmbiguousOccurrence {
  start: number;
  end: number;
  hintText: string;
  action: "buy" | "sell";
  candidates: Array<{ code: string; name: string }>;
  quantityRatio?: number;
}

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
  /**
   * targets 只在消息里有歧义简称（常山 -> 常山北明/常山药业）时携带：
   * 管理员必须逐个确认具体标的，服务端再按 offsets 校验后落库。
   */
  onSet: (
    messageId: string,
    kind: OverrideKind,
    targets?: OverrideTargetChoicePayload,
  ) => void;
  onClear: (messageId: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [pendingKind, setPendingKind] = useState<OverrideKind | null>(null);
  const [sourceHash, setSourceHash] = useState("");
  const [occurrences, setOccurrences] = useState<AmbiguousOccurrence[]>([]);
  const [selection, setSelection] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setPendingKind(null);
    setSourceHash("");
    setOccurrences([]);
    setSelection({});
    setError(null);
  };

  const run = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      if (value === CLEAR_OVERRIDE) {
        reset();
        onClear(messageId);
        return;
      }
      const kind = value as OverrideKind;
      // Only buy/sell can carry a stock target. Everything else takes the
      // plain path and clears any previously stored selection server-side.
      if (kind === "buy" || kind === "sell") {
        const res = await fetch(
          `/api/channel/signal-overrides?messageId=${encodeURIComponent(messageId)}&kind=${kind}`,
        );
        if (res.ok) {
          const body = (await res.json()) as {
            sourceHash?: string;
            occurrences?: AmbiguousOccurrence[];
          };
          const found = body.occurrences ?? [];
          if (found.length > 0) {
            setPendingKind(kind);
            setSourceHash(body.sourceHash ?? "");
            setOccurrences(found);
            setSelection({});
            return;
          }
        }
        // 404/403 或没有歧义：退回普通改判，由服务端再判一次。
      }
      reset();
      onSet(messageId, kind);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "改判失败");
    } finally {
      setBusy(false);
    }
  };

  const confirmAmbiguous = () => {
    if (!pendingKind) return;
    const targets = occurrences
      .map((occurrence) => ({
        start: occurrence.start,
        end: occurrence.end,
        code: selection[`${occurrence.start}|${occurrence.end}`] ?? "",
      }))
      .filter((target) => target.code.length > 0);
    if (targets.length !== occurrences.length) {
      setError("每个歧义简称都要选择一个标的");
      return;
    }
    const kind = pendingKind;
    reset();
    onSet(messageId, kind, { sourceHash, targets });
  };

  const allChosen = occurrences.every(
    (occurrence) => (selection[`${occurrence.start}|${occurrence.end}`] ?? "").length > 0,
  );

  return (
    <span
      className={cn("inline-flex flex-col items-end gap-1", className)}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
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
      {pendingKind && occurrences.length > 0 ? (
        <div className="w-56 rounded-md border border-amber-500/40 bg-amber-50/60 p-2 text-left">
          <p className="mb-1 text-[10px] font-medium text-amber-800">
            这条消息里的简称对应多只股票，请确认
          </p>
          {occurrences.map((occurrence) => {
            const key = `${occurrence.start}|${occurrence.end}`;
            return (
              <label key={key} className="mb-1 flex items-center gap-1 text-[11px] text-ink-soft">
                <span className="w-10 shrink-0 font-medium text-ink">{occurrence.hintText}</span>
                <select
                  value={selection[key] ?? ""}
                  onChange={(event) => {
                    const value = event.target.value;
                    setSelection((prev) => ({ ...prev, [key]: value }));
                  }}
                  className="min-w-0 flex-1 rounded border border-ink/15 bg-white px-1 py-0.5 text-[11px] text-ink-mute outline-none focus:border-teal-900"
                >
                  <option value="">选择标的…</option>
                  {occurrence.candidates.map((candidate) => (
                    <option key={candidate.code} value={candidate.code}>
                      {candidate.name} {candidate.code}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <div className="mt-1 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={reset}
              className="rounded border border-ink/10 bg-white px-1.5 py-0.5 text-[10px] text-ink-mute"
            >
              取消
            </button>
            <button
              type="button"
              disabled={!allChosen || busy}
              onClick={confirmAmbiguous}
              className="rounded bg-teal-900 px-2 py-0.5 text-[10px] font-medium text-white disabled:opacity-40"
            >
              确认改判
            </button>
          </div>
        </div>
      ) : null}
      {error ? <span className="text-[10px] text-red-600">{error}</span> : null}
    </span>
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
  /** 买/卖方向：时间线的圆点颜色靠它区分（红=买、绿=卖）。 */
  side?: "buy" | "sell" | null;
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
  onSet: (row: EvidenceRow, kind: OverrideKind, targets?: OverrideTargetChoicePayload) => void;
  onClear: (row: EvidenceRow) => void;
  /** 正在改判的消息 id */
  pendingId?: string | null;
}

/**
 * 证据表：时间 | 频道 | 召回证据 | 原文（截断）。每一行都能跳回原消息。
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
        这个窗口还没有可展示的分类证据
      </p>
    );
  }
  return (
    // 窄屏：一行一块卡片（时间 + 原文），不再横向滚动；
    // 宽屏：完整表格（时间 | 频道 | 召回证据 | 原文 | 操作）。
    <div className="overflow-x-auto">
      <table className="block w-full text-sm md:table md:min-w-[620px]">
        <thead className="hidden md:table-header-group">
          <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
            <th className="px-4 py-2 font-normal">时间</th>
            {showChannel ? <th className="px-2 py-2 font-normal">频道</th> : null}
            <th className="px-2 py-2 font-normal">召回证据</th>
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
              {/* 召回证据 —— 窄屏收起 */}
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
                        onSet={(messageId, kind, targets) =>
                          override.onSet({ ...row, id: messageId }, kind, targets)
                        }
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
 * 交易证据：按时间线排的证据行（时间 | 频道 | 召回证据 | 原文）。
 *
 * 整行可点 —— 用来跳到下面「频道明细」里那一条。
 */
export function EvidenceTimeline({
  rows,
  onSelect,
  emptyText = "这个窗口还没有可展示的分类证据",
}: {
  rows: EvidenceRow[];
  onSelect?: (row: EvidenceRow) => void;
  emptyText?: string;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-6 text-center text-xs text-ink-mute">{emptyText}</p>;
  }
  return (
    <ul className="relative">
      {/* 安静时间线：去掉卡片外框与每条的分隔线，只留一条细时间轴贯穿左侧。 */}
      <span
        aria-hidden
        className="absolute bottom-2 left-[52px] top-2 w-px bg-ink/10"
      />
      {rows.map((row) => {
        const side = row.side ?? null;
        const dot =
          side === "buy"
            ? "bg-rose-600"
            : side === "sell"
              ? "bg-emerald-700"
              : "bg-ink-pale";
        const actBadge =
          side === "buy" ? (
            <span className="rounded bg-rose-600/10 px-1.5 text-[11px] font-semibold leading-5 text-rose-700">
              买入
            </span>
          ) : side === "sell" ? (
            <span className="rounded bg-emerald-700/10 px-1.5 text-[11px] font-semibold leading-5 text-emerald-800">
              卖出
            </span>
          ) : null;
        return (
          <li key={row.id} className="relative">
            <button
              type="button"
              onClick={() => onSelect?.(row)}
              className={cn(
                "grid w-full grid-cols-[2.5rem_0.9rem_1fr] items-start gap-x-2 rounded-md px-1 py-2 text-left transition hover:bg-paper-tint",
                row.noise && "opacity-60",
              )}
            >
              <span className="pt-0.5 text-right font-mono text-[11px] tabular-nums text-ink-pale">
                {row.time}
              </span>
              <span className="relative flex justify-center pt-[7px]">
                <span className={cn("h-[7px] w-[7px] rounded-full", dot)} />
              </span>
              <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-[12px] font-semibold text-ink">{row.channel}</span>
                  {actBadge}
                  {row.noise ? <NoiseBadge /> : null}
                  {row.confirmed ? <ConfirmedBadge /> : null}
                  {row.override ? <OverrideBadge kind={row.override} /> : null}
                </span>
                <span className="mt-0.5 block text-[13.5px] leading-6 text-ink-soft">
                  {row.content}
                </span>
                {row.matched.length > 0 ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {row.matched.slice(0, 3).map((word) => (
                      <span
                        key={word}
                        className="rounded bg-paper-tint px-1 py-0.5 text-[11px] text-ink-soft"
                      >
                        {word}
                      </span>
                    ))}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 北京时间 HH:mm。 */
export function beijingHm(iso: string): string {
  const bj = beijingShifted(iso);
  if (!bj) return "—";
  return bj.slice(11, 16);
}

/**
 * 把时间戳挪到北京时区（返回 ISO 字符串）。
 *
 * **空值/坏值要挡住** —— `new Date("").toISOString()` 会抛
 * `RangeError: Invalid time value`，整个页面直接崩掉
 * （2026-11-19：不在交易时段时窗口是空的，页面 500）。
 */
function beijingShifted(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return null;
  return new Date(t + 8 * 3600_000).toISOString();
}

/**
 * 北京时间 YYYY-MM-DD HH:mm。
 *
 * 汇总的「更新于」要用这个 —— 只写 HH:mm 看不出是哪一天的，
 * 跨天的时候（比如凌晨跑的那次）会认成今天。
 */
export function beijingStamp(iso: string): string {
  const bj = beijingShifted(iso);
  if (!bj) return "—";
  return `${bj.slice(0, 10)} ${bj.slice(11, 16)}`;
}

/** 北京时间 MM/DD HH:mm。 */
export function beijingDateTime(iso: string): string {
  const bj = beijingShifted(iso);
  if (!bj) return "—";
  return `${bj.slice(5, 10).replace("-", "/")} ${bj.slice(11, 16)}`;
}

/** 北京时间 HH:mm:ss。 */
export function beijingClock(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(11, 19);
}
