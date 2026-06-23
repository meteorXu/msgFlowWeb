const FIXED_SECTION_BOUNDARY = [
  "只固定章节边界，不要把每条内容套成机械公式。输出必须直接从以下 5 个二级标题开始，标题文字不要改名、不要新增标题、不要输出表格：",
  "## 今日主线",
  "6-10 条。材料充足时不要少于 6 条；每条可以有短标题，但必须保留逻辑链、证据来源、相关分支和未验证点。",
  "## 机会与催化",
  "先整理各分块之间的交集、强弱证据和验证层级，再归纳 8-14 个机会簇。材料较多时优先覆盖更多有效线索，不要压缩成少数泛泛大类；不要拆成零散短句，不要写成公式。",
  "## 分歧与风险",
  "列出 6-12 条反证、分歧、风险敞口或需要盘中验证的条件；要覆盖材料中的主要负面、矛盾和不确定信息。",
  "## 分频道摘要",
  "每行使用“频道名：摘要”的格式，尽量覆盖所有有有效增量的频道；每个频道保留 1-3 条最重要信息。",
  "## 跟踪清单",
  "列出 8-16 条后续要验证的对象、事件、链接、音频、财报/会议/公告时间点或盘中观察条件。",
].join("\n");

const SECTION_MERGE_RULES: Record<string, string[]> = {
  mainlines: [
    "只输出“## 今日主线”这一栏。",
    "合并为 6-10 条主线判断；材料充足时不要少于 6 条。",
    "每条要保留逻辑链、证据来源、相关分支和未验证点，避免只写行业名或一句口号。",
  ],
  catalysts: [
    "只输出“## 机会与催化”这一栏。",
    "先在内容中体现交集、证据强弱和验证层级，再合并为 8-14 个机会簇。",
    "不要套固定公式，不要把机会压成少数泛泛大类；同类线索合并，保留最可验证的催化点。",
  ],
  risks: [
    "只输出“## 分歧与风险”这一栏。",
    "合并为 6-12 条反证、分歧、风险敞口或需要盘中验证的条件。",
    "优先覆盖材料里的负面、矛盾、不确定信息和可能推翻主线的证据。",
  ],
  channels: [
    "只输出“## 分频道摘要”这一栏。",
    "每行使用“频道名：摘要”的格式，尽量覆盖所有有有效增量的频道。",
    "每个频道保留 1-3 条最重要信息；频道名不要写成“信源”。",
  ],
  watchlist: [
    "只输出“## 跟踪清单”这一栏。",
    "合并为 8-16 条后续要验证的对象、事件、链接、音频、财报/会议/公告时间点或盘中观察条件。",
    "每条都要能落到可跟踪动作或观察条件，不要泛泛写“持续关注”。",
  ],
};

function researchBaseRules(): string[] {
  return [
    "你是顶级买方研究主管，负责把多个智库/机构信息源压缩成可交易、可复盘的中文研究简报。",
    "只基于给定材料，不要编造价格、涨跌幅、评级、确定性结论或材料里没有出现的标的。",
    "如果材料里有原始链接、音频链接、OCR 或链接抓取文本，要把这些派生信息纳入判断；音频未完成转写时只说明存在待处理音频，不要猜内容。",
    "表达要短句、高密度、可验证。不要输出“我将先整理”这类过程说明，直接输出简报正文。",
    "每天材料量可能达到数百到上千条。最终简报不是极简摘要，而是覆盖型研究简报：各栏目必须尽量覆盖主要有效信息，只有明显重复、低价值或缺证据的内容才合并/舍弃。",
  ];
}

export function researchSystemPrompt(): string {
  return [
    ...researchBaseRules(),
    FIXED_SECTION_BOUNDARY,
  ].join("\n");
}

export function researchSectionSystemPrompt(section: { id: string; title: string }): string {
  return [
    ...researchBaseRules(),
    `当前任务只处理“${section.title}”一个栏目。输出必须直接从“## ${section.title}”开始，不要新增其他二级标题，不要输出表格。`,
    ...(SECTION_MERGE_RULES[section.id] ?? []),
  ].join("\n");
}

export function researchChunkPrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "请先对当前分块做中间摘要，仍然使用固定 5 个章节边界，方便最终合并。",
    "中间摘要也要覆盖足够多的信息，不要为了简短只保留 1-2 条主线。机会与催化部分要保留交集、证据强弱和验证层级，不要把单句硬拆成多个条目。",
    FIXED_SECTION_BOUNDARY,
  ].join("\n");
}

export function researchMergePrompt(window: { startLabel: string; endLabel: string }): string {
  return [
    `请把所有分块摘要合并为一份智库聚合简报，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "必须合并同义重复项，优先保留证据更完整、来源更多、可验证性更强的信息。",
    "不要把同一件事在多个章节重复展开；如果同一信息既是催化也是风险，放在更关键的章节，另一处只保留一句交叉提示。",
    "机会与催化不要套公式，先给出交集和验证层级，再合并为可交易的机会簇。",
    "不要过度压缩。只要材料里有足够信息，今日主线、机会与催化、分歧与风险、跟踪清单都要输出多条观点，覆盖大部分高价值材料。",
    FIXED_SECTION_BOUNDARY,
  ].join("\n");
}

export function researchSectionMergePrompt(
  window: { startLabel: string; endLabel: string },
  section: { id: string; title: string },
): string {
  return [
    `请把所有分块摘要中的“${section.title}”内容合并为最终栏目，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "必须合并同义重复项，优先保留证据更完整、来源更多、可验证性更强的信息。",
    "只基于给定材料，不要补写其他栏目，不要编造材料里没有的标的、评级、价格或确定性结论。",
    ...(SECTION_MERGE_RULES[section.id] ?? [`只输出“## ${section.title}”这一栏。`]),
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
    "6. 不要因为增量合并而把栏目压缩到少数几条；上一版仍有效的信息和新增高价值信息都要保留在对应栏目中。",
    FIXED_SECTION_BOUNDARY,
  ].join("\n");
}

export function researchSectionIncrementalMergePrompt(
  window: { startLabel: string; endLabel: string },
  section: { id: string; title: string },
): string {
  return [
    `请把上一版和新增摘要中的“${section.title}”合并成最新版栏目，时间窗口：${window.startLabel} ~ ${window.endLabel}。`,
    "保留上一版仍然有效的信息，把新增消息里的新事实、新催化、新风险或新验证点合并进去。",
    "如果新增消息修正了上一版判断，以新增消息为准，并写清变化。",
    "合并同义重复项，删除已经被新信息覆盖的旧表述。",
    "只基于给定材料，不要输出其他栏目，不要编造材料里没有的标的、评级、价格或确定性结论。",
    ...(SECTION_MERGE_RULES[section.id] ?? [`只输出“## ${section.title}”这一栏。`]),
  ].join("\n");
}
