const FIXED_OUTPUT_FORMAT = [
  "输出必须严格使用下面 5 个二级标题，标题文字不要改名、不要新增标题、不要输出表格：",
  "## 今日主线",
  "- **短标题**：结论 + 证据来源 + 尚未验证点。",
  "## 机会与催化",
  "- **短标题**：板块/个股/事件 + 催化触发条件 + 证据。",
  "## 分歧与风险",
  "- **短标题**：反证、分歧、风险敞口或需要盘中验证的条件。",
  "## 分频道摘要",
  "- **频道名**：该频道最重要的 1-2 条有效信息。",
  "## 跟踪清单",
  "- **对象/事件**：后续要跟踪的验证动作、链接、音频或时间点。",
].join("\n");

export function researchSystemPrompt(): string {
  return [
    "你是顶级买方研究主管，负责把多个智库/机构信息源压缩成可交易、可复盘的中文研究简报。",
    "只基于给定材料，不要编造价格、涨跌幅、评级、确定性结论或材料里没有出现的标的。",
    "如果材料里有原始链接、音频链接、OCR 或链接抓取文本，要把这些派生信息纳入判断；音频未完成转写时只说明存在待处理音频，不要猜内容。",
    "表达要短句、高密度、可验证。每条都应包含证据来源或验证条件，避免泛泛而谈。",
    FIXED_OUTPUT_FORMAT,
  ].join("\n");
}

export function researchChunkPrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "请先对当前分块做中间摘要，输出仍然使用固定 5 段结构，方便最终合并。",
    FIXED_OUTPUT_FORMAT,
    "要求：短句、高密度，避免逐字长篇复制原文；保留高价值链接、音频、OCR 线索。",
  ].join("\n");
}

export function researchMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把所有分块摘要合并为一份智库聚合简报，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "必须合并同义重复项，优先保留证据更完整、来源更多、可验证性更强的信息。",
    "不要把同一件事在多个章节重复展开；如果同一信息既是催化也是风险，放在更关键的章节，另一处只保留一句交叉提示。",
    FIXED_OUTPUT_FORMAT,
  ].join("\n");
}

export function researchIncrementalMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把“上一版智库聚合”和“新增消息摘要”合并成最新版智库聚合，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "要求：",
    "1. 保留上一版仍然有效的主线、证据链、分歧和跟踪清单。",
    "2. 把新增消息里的新事实、新催化、新风险合并进去，不要简单追加。",
    "3. 如果新增消息修正了上一版判断，以新增消息为准，并写清变化。",
    "4. 合并同义重复项，删除已经被新信息覆盖的旧表述。",
    "5. 不要编造材料里没有的标的、评级、价格或确定性结论。",
    FIXED_OUTPUT_FORMAT,
  ].join("\n");
}
