/**
 * wechat-format.ts - Markdown → 微信富文本兼容格式。
 *
 * 微信编辑器对 markdown 的支持(实测):
 * - `**bold**` → 加粗(微信原生支持)
 * - `*italic*` → 斜体
 * - `` `code` `` → 等宽
 * - 数字列表 `1.` → 原生
 * - 但 `##` / `###` 不渲染为标题层级
 * - 链接 `[text](url)` 不渲染,只显示 markdown 源码
 *
 * 策略:
 * - `## section` → `\n【Section】\n`(方括号,微信里视觉是标题感)
 * - `### sub` → `\n▎ Sub\n`(竖线标记,适合排版)
 * - `- item` → `• item`
 * - `[text](url)` → `text`(微信需要手动加链接;为安全起见,直接剥掉 URL,避免被反垃圾)
 * - 顶部加 masthead(海鲸 · 盘前早知道 · 日期)
 * - 底部加 data source + 风险提示
 */

export function wechatFormat(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      out.push("");
      continue;
    }

    // H2 → 【Section】
    if (line.startsWith("## ")) {
      const title = line.slice(3).trim();
      out.push("");
      out.push(`【${title}】`);
      out.push("");
      continue;
    }

    // H3 → ▎ Sub
    if (line.startsWith("### ")) {
      const title = line.slice(4).trim();
      out.push(`▎ ${title}`);
      continue;
    }

    // H1 / H4+ → 退化为段落
    if (line.startsWith("# ")) {
      out.push(line.slice(2).trim());
      continue;
    }

    // - 列表 → •
    if (line.match(/^[-*]\s+/)) {
      const content = line.replace(/^[-*]\s+/, "");
      out.push(`• ${inlineFormat(content)}`);
      continue;
    }

    // 数字列表保留
    if (line.match(/^\d+\.\s+/)) {
      out.push(line.replace(/^(\d+\.)\s+/, "$1 "));
      continue;
    }

    // 引用
    if (line.startsWith("> ")) {
      out.push(`> ${line.slice(2).trim()}`);
      continue;
    }

    // 普通段落
    out.push(inlineFormat(line));
  }

  // 收尾 — 折叠空行(连续 2 个以上 → 1 个)
  const compact: string[] = [];
  for (const l of out) {
    if (l === "" && compact[compact.length - 1] === "") continue;
    compact.push(l);
  }

  // 头尾包装
  const head = "海鲸 · 盘前早知道";
  const foot = "\n——\n数据来源:海鲸 · 风险提示:股市有风险,入市需谨慎";

  return head + "\n\n" + compact.join("\n").trim() + foot;
}

/**
 * 行内格式转换:
 * - 剥掉 markdown 链接 `[text](url)` → `text`(避免暴露 url,微信里安全)
 * - 保留 `**bold**` / `*italic*` / `` `code` ``
 */
function inlineFormat(text: string): string {
  return text
    // 链接 [text](url) → text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    // 残留的孤立 [text] → text
    .replace(/\[([^\]]+)\]/g, "$1");
}
