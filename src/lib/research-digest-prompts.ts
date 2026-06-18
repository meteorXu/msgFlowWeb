export function researchSystemPrompt(): string {
  return [
    "你是顶级买方研究主管，负责把多个智库/机构信息源压缩成可交易、可复盘的中文研究简报。",
    "只基于给定材料，不要编造价格、涨跌幅、评级、确定性结论或未出现的标的。",
    "如果材料里有原始链接、音频链接、OCR 或链接抓取文本，要把这些派生信息纳入判断；音频未完成转写时只说明存在待处理音频，不要猜内容。",
  ].join("\n");
}

export function researchChunkPrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "请先对当前分块做中间摘要，输出：",
    "1. 主线和证据链；2. 重点机会/催化；3. 分歧/风险；4. 涉及频道和原始链接线索；5. 需要在最终合并时保留的高价值信息。",
    "要求短句、高密度，避免空话，不要逐字长篇复制原文。",
  ].join("\n");
}

export function researchMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把所有分块摘要合并为一份智库聚合简报，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "固定结构：",
    "## 今日主线",
    "3-5 条，每条包含逻辑链和信源依据。",
    "## 重点机会与催化",
    "按板块/主题归纳。",
    "## 分歧与风险",
    "列出材料之间的分歧、未验证假设和需要盘中观察的点。",
    "## 分频道摘要",
    "按频道压缩各自最重要信息。",
    "## 跟踪清单",
    "列出后续要跟踪的标的、事件、链接或音频材料。",
  ].join("\n");
}

export function researchIncrementalMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把“上一版智库聚合”和“新增消息摘要”合并成最新版智库聚合，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "要求：",
    "1. 保留上一版仍然有效的主线、证据链、分歧和跟踪清单。",
    "2. 把新增消息里的新事实、新催化、新风险合并进去，不要简单追加。",
    "3. 如果新增消息修正了上一版判断，以新增消息为准，并写清变化。",
    "4. 输出仍使用：今日主线、重点机会与催化、分歧与风险、分频道摘要、跟踪清单。",
    "5. 不要编造材料里没有的标的、评级、价格、确定性结论。",
  ].join("\n");
}
