/**
 * 从模型输出里抠出一个 JSON 对象。
 *
 * 为什么需要这个：
 * 复盘要求模型只输出 JSON，但实际输出经常带 ```json 围栏、前后多一句说明、
 * 或者字符串内容里带花括号。"取第一个 { 到最后一个 }" 这种做法在
 * "...{"a":1}...说明里有 }..." 的情况下会切出非法 JSON。
 *
 * 2026-11-05 就是这么丢的：LLM 调用成功（1929 output tokens），
 * 解析失败（llm_bad_json），当天没有复盘。而同一份输入在 11-04 是成功的 ——
 * 说明模型的输出外形不固定，解析必须能容错。
 */

/** 去掉 markdown 代码围栏（```json ... ``` 或 ``` ... ```）。 */
export function stripCodeFences(raw: string): string {
  const text = raw.trim();
  const fence = text.match(/^```[A-Za-z0-9_-]*\s*\n([\s\S]*?)\n?```$/);
  return fence ? fence[1].trim() : text;
}

/** 去掉对象/数组结尾处多余的逗号（JSON.parse 不接受尾逗号）。 */
function dropTrailingCommas(text: string): string {
  return text.replace(/,\s*([}\]])/g, "$1");
}

/**
 * 找出第一个括号配平、且能成功解析的 JSON 对象。
 *
 * 逐个候选起点尝试：字符串里的花括号不参与配平计数，
 * 转义引号也不打断字符串状态。
 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = stripCodeFences(raw);
  if (!text) return null;

  const candidates: string[] = [];

  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];

      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        if (inString) escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;

      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          candidates.push(text.slice(start, i + 1));
          break;
        }
      }
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 试下一个候选
    }
    // 尾逗号这种小毛病可以修一下再试
    try {
      const parsed = JSON.parse(dropTrailingCommas(candidate));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 继续
    }
  }

  return null;
}
