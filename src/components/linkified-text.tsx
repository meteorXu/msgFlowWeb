import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

interface LinkifiedTextProps {
  text: string;
  className?: string;
}

const URL_RE = /(https?:\/\/[^\s<>"'，。！？；；、]+|www\.[^\s<>"'，。！？；；、]+)/gi;
const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|www\.[^\s)]+)\)/gi;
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
  const normalizedText = normalizeHtmlWhitespace(text);

  const pushUrlifiedText = (value: string, keyPrefix: string) => {
    let lastIndex = 0;
    for (const match of value.matchAll(URL_RE)) {
      const raw = match[0];
      const index = match.index ?? 0;
      if (index > lastIndex) {
        nodes.push(value.slice(lastIndex, index));
      }

      const { url, suffix } = splitUrlToken(raw);
      if (url) {
        nodes.push(
          <a
            key={`${keyPrefix}-${index}-${url}`}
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

    if (lastIndex < value.length) {
      nodes.push(value.slice(lastIndex));
    }
  };

  let lastMarkdownIndex = 0;
  for (const match of normalizedText.matchAll(MARKDOWN_LINK_RE)) {
    const full = match[0];
    const label = match[1];
    const href = match[2];
    const index = match.index ?? 0;
    if (index > lastMarkdownIndex) {
      pushUrlifiedText(normalizedText.slice(lastMarkdownIndex, index), `text-${index}`);
    }

    const { url, suffix } = splitUrlToken(href);
    if (url && label) {
      nodes.push(
        <a
          key={`md-${index}-${url}`}
          href={normalizeHref(url)}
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
    pushUrlifiedText(normalizedText.slice(lastMarkdownIndex), `text-${lastMarkdownIndex}`);
  }

  return <span className={cn("whitespace-pre-wrap break-words", className)}>{nodes}</span>;
}
