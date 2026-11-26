import type { ReactNode } from "react";
import { cleanLinkUrl } from "@/lib/ingest-payload";
import { cn } from "@/lib/utils";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

export interface TextHighlight {
  /** 相对**归一化后**文本的偏移（与 normalizeHtmlWhitespace 之后的文本对齐） */
  start: number;
  end: number;
  /** 语义类别，决定配色 */
  tone?:
    | "buy"
    | "sell"
    | "watch"
    | "position"
    | "board"
    | "plan"
    | "review"
    | "research"
    | "experience";
}

interface LinkifiedTextProps {
  text: string;
  className?: string;
  /** 需要高亮的片段（例如买卖动作词） */
  highlights?: TextHighlight[];
}

const HIGHLIGHT_TONES: Record<NonNullable<TextHighlight["tone"]>, string> = {
  buy: "bg-red-50 text-red-700 decoration-red-300",
  sell: "bg-emerald-50 text-emerald-700 decoration-emerald-300",
  watch: "bg-sky-50 text-sky-700 decoration-sky-300",
  position: "bg-amber-50 text-amber-800 decoration-amber-300",
  board: "bg-violet-50 text-violet-700 decoration-violet-300",
  // 盘前计划用靛蓝（往前看），复盘用灰（回头看）——
  // 和买卖的红绿一眼能分开，不会在消息流里看串。
  plan: "bg-indigo-50 text-indigo-700 decoration-indigo-300",
  review: "bg-slate-100 text-slate-700 decoration-slate-300",
  // 研报用棕色（一份文档），和买卖的红绿、计划的靛蓝都分得开
  research: "bg-amber-50 text-amber-900 decoration-amber-300",
  // 个人经验用青绿（方法论）
  experience: "bg-teal-50 text-teal-800 decoration-teal-300",
};

const URL_RE = /(https?:\/\/[^\s<>"'，。！？；；、]+|www\.[^\s<>"'，。！？；；、]+)/gi;
const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|www\.[^\s)]+)\)/gi;
const TRAILING_PUNCTUATION_RE = /[),.;:!?，。！？；、）】]+$/;

function normalizeHref(raw: string): string {
  const cleaned = cleanLinkUrl(raw);
  return cleaned.startsWith("http://") || cleaned.startsWith("https://") ? cleaned : `https://${cleaned}`;
}

function splitUrlToken(token: string): { url: string; suffix: string } {
  const match = token.match(TRAILING_PUNCTUATION_RE);
  if (!match) return { url: token, suffix: "" };
  return {
    url: token.slice(0, -match[0].length),
    suffix: match[0],
  };
}

export function LinkifiedText({ text, className, highlights }: LinkifiedTextProps) {
  const nodes: ReactNode[] = [];
  const normalizedText = normalizeHtmlWhitespace(text);

  // 把一段纯文本按高亮区间切开，命中的部分包一层 <mark>。
  const pushHighlighted = (value: string, offset: number, keyPrefix: string) => {
    if (!highlights || highlights.length === 0) {
      nodes.push(value);
      return;
    }
    const end = offset + value.length;
    let cursor = offset;
    let hit = 0;
    for (const range of highlights) {
      if (range.end <= cursor) continue;
      if (range.start >= end) break;
      const from = Math.max(range.start, cursor);
      const to = Math.min(range.end, end);
      if (from > cursor) {
        nodes.push(value.slice(cursor - offset, from - offset));
      }
      const tone = range.tone ?? "watch";
      nodes.push(
        <mark
          key={`${keyPrefix}-hl-${range.start}`}
          className={cn(
            "rounded-sm px-0.5 font-medium underline decoration-1 underline-offset-2",
            HIGHLIGHT_TONES[tone],
          )}
        >
          {value.slice(from - offset, to - offset)}
        </mark>,
      );
      cursor = to;
      hit += 1;
    }
    if (hit === 0) {
      nodes.push(value);
      return;
    }
    if (cursor < end) nodes.push(value.slice(cursor - offset));
  };

  const pushUrlifiedText = (value: string, keyPrefix: string, offset: number) => {
    let lastIndex = 0;
    for (const match of value.matchAll(URL_RE)) {
      const raw = match[0];
      const index = match.index ?? 0;
      if (index > lastIndex) {
        pushHighlighted(value.slice(lastIndex, index), offset + lastIndex, keyPrefix);
      }

      const { url, suffix } = splitUrlToken(raw);
      const cleanedUrl = cleanLinkUrl(url);
      if (cleanedUrl) {
        nodes.push(
          <a
            key={`${keyPrefix}-${index}-${cleanedUrl}`}
            href={normalizeHref(cleanedUrl)}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 break-all hover:text-sky-900"
          >
            {cleanedUrl}
          </a>,
        );
      }
      if (suffix) nodes.push(suffix);
      lastIndex = index + raw.length;
    }

    if (lastIndex < value.length) {
      pushHighlighted(value.slice(lastIndex), offset + lastIndex, keyPrefix);
    }
  };

  let lastMarkdownIndex = 0;
  for (const match of normalizedText.matchAll(MARKDOWN_LINK_RE)) {
    const full = match[0];
    const label = match[1];
    const href = match[2];
    const index = match.index ?? 0;
    if (index > lastMarkdownIndex) {
      pushUrlifiedText(normalizedText.slice(lastMarkdownIndex, index), `text-${index}`, lastMarkdownIndex);
    }

    const { url, suffix } = splitUrlToken(href);
    const cleanedUrl = cleanLinkUrl(url);
    if (cleanedUrl && label) {
      nodes.push(
        <a
          key={`md-${index}-${cleanedUrl}`}
          href={normalizeHref(cleanedUrl)}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 break-all hover:text-sky-900"
        >
          {label}
        </a>,
      );
    }
    if (suffix) nodes.push(suffix);
    lastMarkdownIndex = index + full.length;
  }

  if (lastMarkdownIndex < normalizedText.length) {
    pushUrlifiedText(normalizedText.slice(lastMarkdownIndex), `text-${lastMarkdownIndex}`, lastMarkdownIndex);
  }

  return <span className={cn("whitespace-pre-wrap break-words", className)}>{nodes}</span>;
}
