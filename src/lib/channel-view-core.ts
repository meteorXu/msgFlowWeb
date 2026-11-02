/**
 * 频道观点解析的公共内核 —— kol-compare 与 personal-digest 共用。
 *
 * 解决的问题:
 *
 * 1) 重复实现
 *    parseJsonObject / evidence 校验 / attitude 归一 此前在
 *    kol-compare-core.ts 与 personal-digest-prompt.ts 里各写了一份(逐行相同),
 *    任何一处修 bug 都会漏掉另一处 —— 这就是"[object Object]"同时出现在两个页面的原因。
 *
 * 2) "[object Object]" 缺陷
 *    LLM 偶尔把本该是字符串的字段(coreView / summary / quote)返回成对象或数组。
 *    早期实现用 String(value) 兜底,结果 "[object Object]" 被当成合法正文渲染出来,
 *    而且 `!coreView` 这类空值守卫拦不住 —— 因为 "[object Object]" 是非空字符串。
 *    现在统一走 asText():对象会尝试提取可读字段,都取不到就返回空串,
 *    由调用方的空值守卫正常拒绝,不会把垃圾文本渲染到页面上。
 */

/** 从模型输出里抽出 JSON 对象(容忍 ```json 包裹与前后缀说明)。 */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw
    .replace(/^\s*```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * 把模型返回的任意值安全地转成文本。
 * 字符串 → 归一空白；数字/布尔 → 字符串；数组 → 逐项拼接；
 * 对象 → 依次尝试 text / content / summary / main / value / coreView / view / detail。
 * 都不行就返回空串 —— 绝不返回 "[object Object]"。
 */
export function asText(value: unknown): string {
  if (typeof value === "string") return value.replace(/\s+/g, " ").trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => asText(item))
      .filter(Boolean)
      .join("；");
  }
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of ["text", "content", "summary", "main", "value", "coreView", "view", "detail"]) {
      if (typeof obj[key] === "string") {
        const text = asText(obj[key]);
        if (text) return text;
      }
    }
  }
  return "";
}

/** 观点倾向归一:不在白名单内一律落回「中性」。 */
export function normalizeAttitude<T extends string>(value: unknown, allowed: readonly T[]): T {
  const attitude = asText(value);
  if ((allowed as readonly string[]).includes(attitude)) return attitude as T;
  const neutral = allowed.find((item) => item === "中性");
  return (neutral ?? allowed[0]) as T;
}

export interface ViewEvidenceSource {
  messageId: string;
  createdAt: string;
  content: string;
}

export interface ViewEvidence {
  messageId: string;
  createdAt: string;
  quote: string;
}

/**
 * 校验模型给的证据:必须是输入里真实存在的 messageId,
 * quote 必须是对应原文里连续且完全一致的片段(不许改写、不许超长)。
 * 不通过的整条丢弃 —— 这是"结论可溯源"的底线。
 */
export function validateEvidence(
  rawItems: unknown,
  sources: ViewEvidenceSource[],
  options: { maxQuoteLength?: number; maxItems?: number } = {},
): ViewEvidence[] {
  const maxQuoteLength = options.maxQuoteLength ?? 220;
  const maxItems = options.maxItems ?? 3;
  const sourceById = new Map(sources.map((source) => [source.messageId, source]));
  if (!Array.isArray(rawItems)) return [];

  return rawItems
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const candidate = item as Record<string, unknown>;
      const messageId = asText(candidate.messageId);
      const quote = asText(candidate.quote);
      const source = sourceById.get(messageId);
      if (!source || !quote) return [];
      if (quote.length > maxQuoteLength) return [];
      if (!source.content.includes(quote)) return [];
      return [{ messageId, createdAt: source.createdAt, quote }];
    })
    .slice(0, maxItems);
}
