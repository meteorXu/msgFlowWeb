import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface LinkifiedTextProps {
  text: string;
  className?: string;
}

const URL_RE = /(https?:\/\/[^\s<>"'，。！？；；、]+|www\.[^\s<>"'，。！？；；、]+)/gi;
const TRAILING_PUNCTUATION_RE = /[),.;:!?，。！？；、）】]+$/;

function normalizeHref(raw: string): string {
  return raw.startsWith("http://") || raw.startsWith("https://") ? raw : `https://${raw}`;
}

function splitUrlToken(token: string): { url: string; suffix: string } {
  const match = token.match(TRAILING_PUNCTUATION_RE);
  if (!match) return { url: token, suffix: "" };
  return {
    url: token.slice(0, -match[0].length),
    suffix: match[0],
  };
}

export function LinkifiedText({ text, className }: LinkifiedTextProps) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_RE)) {
    const raw = match[0];
    const index = match.index ?? 0;
    if (index > lastIndex) {
      nodes.push(text.slice(lastIndex, index));
    }

    const { url, suffix } = splitUrlToken(raw);
    if (url) {
      nodes.push(
        <a
          key={`${index}-${url}`}
          href={normalizeHref(url)}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 break-all hover:text-sky-900"
        >
          {url}
        </a>,
      );
    }
    if (suffix) nodes.push(suffix);
    lastIndex = index + raw.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <span className={cn("whitespace-pre-wrap break-words", className)}>{nodes}</span>;
}
