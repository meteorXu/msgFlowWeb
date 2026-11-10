"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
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
  /** 分条要点 */
  points: string[];
  /** 判定为「其实不算」的消息 id */
  noiseIds: string[];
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
    <div className="mb-3 flex items-end justify-between gap-3">
      <h2 className="flex items-baseline gap-2 text-[15px] font-bold text-ink">
        <span
          className="inline-flex h-5 w-5 items-center justify-center rounded-[3px] font-mono text-[11px] font-bold text-white"
          style={{ background: TEAL }}
        >
          {no}
        </span>
        {title}
      </h2>
      {note ? <span className="shrink-0 text-[11px] text-ink-mute">{note}</span> : null}
    </div>
  );
}

/** LLM 汇总块：headline + 分条要点。 */
export function DigestBlock({ digest }: { digest: DigestView }) {
  return (
    <div className="rounded-lg border border-ink/10 bg-paper-tint p-5">
      {digest.headline ? (
        <h3 className="font-serif-cn text-[15px] font-bold leading-7 text-ink">
          {digest.headline}
        </h3>
      ) : null}
      {digest.points.length > 0 ? (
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
}

/** 原文截断 —— 证据表里只给个头，完整原文去频道里看。 */
export function clipText(text: string, max = 60): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 证据表：时间 | 频道 | 命中标记 | 原文（截断）。每一行都能跳回原消息。 */
export function EvidenceTable({ rows }: { rows: EvidenceRow[] }) {
  const router = useRouter();

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-center text-xs text-ink-mute">
        这一页还没有命中任何标记
      </p>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[620px] text-sm">
        <thead>
          <tr className="border-b border-ink/10 text-left text-[11px] uppercase tracking-wider text-ink-mute">
            <th className="px-4 py-2 font-normal">时间</th>
            <th className="px-2 py-2 font-normal">频道</th>
            <th className="px-2 py-2 font-normal">命中标记</th>
            <th className="px-4 py-2 font-normal">原文</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={() =>
                router.push(`/zhibojian?channelId=${row.channelId}&messageId=${row.id}`)
              }
              className={cn(
                "cursor-pointer border-b border-ink/5 align-top transition last:border-0 hover:bg-paper-tint",
                row.noise && "opacity-60",
              )}
            >
              <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-ink-mute">
                {row.time}
              </td>
              <td className="whitespace-nowrap px-2 py-2 text-xs">
                <Link
                  href={`/zhibojian?channelId=${row.channelId}`}
                  onClick={(event) => event.stopPropagation()}
                  className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
                >
                  {row.channel}
                </Link>
              </td>
              <td className="px-2 py-2">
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
              <td className="px-4 py-2 text-[13px] leading-6">
                <Link
                  href={`/zhibojian?channelId=${row.channelId}&messageId=${row.id}`}
                  onClick={(event) => event.stopPropagation()}
                  className="text-ink-soft underline decoration-sky-300 underline-offset-2 hover:text-ink"
                >
                  {row.content}
                </Link>
                {row.noise ? <NoiseBadge className="ml-1.5 align-middle" /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 北京时间 HH:mm。 */
export function beijingHm(iso: string): string {
  const bj = new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString();
  return bj.slice(11, 16);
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
