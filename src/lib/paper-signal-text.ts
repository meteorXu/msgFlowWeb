import { normalizeHtmlWhitespace } from "@/lib/text-normalize";
import { prepareSignalText } from "@/lib/trading-signal";

function maskPaperRange(text: string, start: number, end: number): string {
  const middle = text.slice(start, end).replace(/[^\r\n]/g, " ");
  return text.slice(0, start) + middle + text.slice(end);
}

/**
 * Paper-desk exclusions for portfolio/theme wording. Keep these local so the
 * shared classifier and its persisted rule version do not change.
 */
export function maskPaperThemePhrases(text: string): string {
  let out = text;
  const phrases = [
    "机器人产业链",
    "机器人组合",
    "机器人板块",
    "机器人方向",
    "机器人题材",
    "机器人概念",
    "机器人赛道",
    "机器人行业",
    "机器人基本上全清了",
    "切了些机器人",
  ].sort((a, b) => b.length - a.length);
  for (const phrase of phrases) {
    let at = out.indexOf(phrase);
    while (at >= 0) {
      out = maskPaperRange(out, at, at + phrase.length);
      at = out.indexOf(phrase, at + phrase.length);
    }
  }
  return out;
}

/**
 * Ignore another speaker's quoted reply tail. Offsets stay identical because
 * every masked character is replaced, never removed.
 */
export function maskPaperReplyTail(text: string): string {
  let out = text;
  for (const match of text.matchAll(/-{2,}[ \t]*回复\s*[@＠][^\n\r]*/g)) {
    const start = match.index ?? 0;
    out = maskPaperRange(out, start, start + match[0].length);
  }
  for (const match of out.matchAll(/(^|\r?\n)[ \t]*@[^\n\r：:]{2,24}[：:][^\n\r]*/g)) {
    const lead = match[1]?.length ?? 0;
    const start = (match.index ?? 0) + lead;
    out = maskPaperRange(out, start, start + match[0].length - lead);
  }
  return out;
}

/** Canonical text pipeline shared by the replay and the override resolver. */
export function buildPaperSignalText(
  content: string,
  channelName?: string | null,
  kolNickname?: string | null,
): { normalized: string; text: string; paperText: string } {
  const normalized = normalizeHtmlWhitespace(content || "");
  const text = prepareSignalText(normalized, channelName, kolNickname);
  return {
    normalized,
    text,
    paperText: maskPaperThemePhrases(maskPaperReplyTail(text)),
  };
}
