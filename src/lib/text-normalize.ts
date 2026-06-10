export function normalizeHtmlWhitespace(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&#160;/gi, " ")
    .replace(/&#x[aA]0;/g, " ")
    .replace(/\u00a0/g, " ");
}

function compactForDuplicateCheck(text: string): string {
  return normalizeHtmlWhitespace(text).replace(/\s+/g, "");
}

export function appendUniqueOcrText(content: string | null | undefined, ocrTexts: (string | null | undefined)[]): string {
  let merged = normalizeHtmlWhitespace(content ?? "");
  let mergedCompact = compactForDuplicateCheck(merged);

  for (const rawText of ocrTexts) {
    const text = normalizeHtmlWhitespace(rawText ?? "").trim();
    if (!text) continue;

    const compact = compactForDuplicateCheck(text);
    if (!compact || mergedCompact.includes(compact)) continue;

    merged = [merged, text].filter(Boolean).join("\n");
    mergedCompact = compactForDuplicateCheck(merged);
  }

  return merged;
}
