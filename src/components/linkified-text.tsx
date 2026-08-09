import type { ReactNode } from "react";
import { cleanLinkUrl } from "@/lib/ingest-payload";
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
    pushUrlifiedText(normalizedText.slice(lastMarkdownIndex), `text-${lastMarkdownIndex}`);
  }

  return <span className={cn("whitespace-pre-wrap break-words", className)}>{nodes}</span>;
}
