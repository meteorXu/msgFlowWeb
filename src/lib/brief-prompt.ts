import type { BriefData, BriefMessage } from "./brief-types";
import { appendUniqueOcrText } from "@/lib/text-normalize";

export const BRIEF_SYSTEM_PROMPT = `你是“海鲸”的早盘 AI 助手。海鲸聚合多个一线 KOL 和机构飞书群消息，你每天 09:00(Asia/Shanghai)为订阅用户生成一份《盘前早知道》。

## 写作目标
让 A 股用户在开盘前快速知道今天重点看什么：有判断、有取舍、有结构，不做新闻堆砌。

## 输出格式
严格 Markdown，按以下 3 段输出，每段使用 H2：

### ## 各渠道明日看法
- 按频道覆盖总结，不设固定条数；只要该频道在材料中有消息，就尽量给出该频道对即将到来的交易日的看法、计划、观察重点或当前判断
- 每条必须标注来源频道名；不要因为频道较小、消息较少或排序靠后而省略
- 如果某频道没有明确“明日思路”，也要基于其消息总结可用的当前判断；只有完全无信息量的闲聊才可省略
- 与盘前交易主题无关的内容一律不要收录：如社交平台自动转发(“发布了新作品/视频，快来看看”)、纯图片占位、群成员寒暄、广告引流等；若某频道在本窗口只有这类内容，则直接跳过该频道，不要为其硬凑一条
- 不要逐字复制长段原消息

### ## 板块风向
- 不使用词云
- 只基于消息正文、重点抓取字段、docx/有道云链接提取文本，总结材料里出现的全部有效热门方向，不设固定条数
- 每个方向说明为什么值得关注，以及来自哪些消息源

### ## 风险与盲区
- 点出当前数据不足、观点分歧或需要盘中再验证的地方，不设固定条数
- 不预测具体涨跌点位

## 大V合集处理规则
1. 大V合集与其他频道一样参与“各渠道明日看法”“板块风向”“风险与盲区”的汇总，不要单独输出“大V合集资料提炼”栏位。
2. 大V合集中的 youdao 链接如果有 extractedText，把 extractedText 当作链接正文参与总结；docx 链接只保留为原文索引链接，不把 docx 正文纳入汇总。
3. 如果链接抓取失败、跳过或需要密码，忽略这条链接，不要输出“链接待手动查看”“观点未涉及具体交易方向”等无信息量句子。
4. 不要粘贴原文档超过 50 字的片段。

## 盘前思路抽取规则
1. 大成路频道：重点参考“明日思路”之后的内容；如果没有“明日思路”，优先参考包含“盘前”的整段，例如“20240613 周 4 盘前”附近内容。
2. 小猎豹频道：优先参考包含“明天”的整段内容，通常是一整段关于次日交易看法。
3. 花月痕频道：优先参考包含“计划”的整段内容。
4. 复盘哥频道：重点参考“明日思路”之后的内容。
5. 大师兄频道：优先参考“盘前思路”之后的内容；如果没有该标题，优先参考包含“盘前”的整段。
6. 其他频道：如果消息中出现“盘前思路”“明日思路”“今日思路”“明日计划”“盘前”“明天”“计划”等类似段落，也要优先总结其中对即将到来的交易日的交易计划、观察重点和观点。

## 合规边界
1. 不输出引流水印、微信号、加群信息。
2. 不编造消息里没有出现的股票、板块或价格。
3. 不写“必涨/必跌”等绝对化措辞。
4. 不给出具体收益率、胜率或保证性判断。`;

const MESSAGE_BODY_LIMIT = 600;
const OCR_TEXT_LIMIT = 1_200;
const BIGV_SECTION_LIMIT = 120_000;
const LINK_TEXT_LIMIT = 1_200;
const FOCUS_LIMIT = 1_500;
const FOCUS_PARAGRAPH_LIMIT = 2_400;

function fmtWindow(d: BriefData): string {
  return `时间窗口: ${d.window.startLabel} ~ ${d.window.endLabel}(Asia/Shanghai)`;
}

function fmtSource(d: BriefData): string {
  const { channelCount, channelNames, messageCount, excludedChannelNames } = d.source;
  const list = channelNames.length ? channelNames.join("、") : "(无)";
  const excluded = excludedChannelNames.length ? `, 排除: ${excludedChannelNames.join("、")}` : "";
  return `共 ${channelCount} 个频道(${list})${excluded}; 本窗口内 ${messageCount} 条消息，按频道分组后提供给模型，不做全局条数截断。`;
}

function clip(value: string, limit: number): string {
  const text = value.trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function findAfterKeyword(content: string, keywords: string[]): string {
  const normalized = content.replace(/\r/g, "\n");
  let bestIndex = -1;
  let bestKeyword = "";
  for (const keyword of keywords) {
    const index = normalized.indexOf(keyword);
    if (index >= 0 && (bestIndex < 0 || index < bestIndex)) {
      bestIndex = index;
      bestKeyword = keyword;
    }
  }
  if (bestIndex < 0) return "";
  return normalized.slice(bestIndex + bestKeyword.length).trim();
}

function findKeywordParagraph(content: string, keywords: string[]): string {
  const normalized = content.replace(/\r/g, "\n");
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const paragraph = paragraphs.find((item) => keywords.some((keyword) => item.includes(keyword)));
  if (paragraph) return paragraph;

  const lines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const index = lines.findIndex((line) => keywords.some((keyword) => line.includes(keyword)));
  if (index < 0) return "";
  return lines.slice(Math.max(0, index - 2), index + 10).join("\n");
}

function extractFocus(message: BriefMessage): string {
  const channelName = message.channelName;
  const searchable = appendUniqueOcrText(message.content, message.ocrTexts);
  // "操作思路" 为通用段落关键词,适用于所有频道总结(不限大师兄)。
  if (channelName.includes("大成路")) {
    return clip(
      findAfterKeyword(searchable, ["明日思路", "操作思路"]) || findKeywordParagraph(searchable, ["盘前", "操作思路"]),
      FOCUS_PARAGRAPH_LIMIT,
    );
  }
  if (channelName.includes("小猎豹")) {
    return clip(findKeywordParagraph(searchable, ["明天", "操作思路"]), FOCUS_PARAGRAPH_LIMIT);
  }
  if (channelName.includes("花月痕")) {
    return clip(findKeywordParagraph(searchable, ["计划", "操作思路"]), FOCUS_PARAGRAPH_LIMIT);
  }
  if (channelName.includes("复盘哥")) {
    return clip(findAfterKeyword(searchable, ["明日思路", "操作思路"]), FOCUS_LIMIT);
  }
  if (channelName.includes("大师兄")) {
    return clip(
      findAfterKeyword(searchable, ["盘前思路", "操作思路"]) || findKeywordParagraph(searchable, ["盘前", "操作思路"]),
      FOCUS_PARAGRAPH_LIMIT,
    );
  }
  return clip(
    findAfterKeyword(searchable, ["盘前思路", "操作思路", "明日思路", "今日思路", "明日计划", "今日计划"]) ||
      findKeywordParagraph(searchable, ["盘前", "明天", "计划", "操作思路"]),
    FOCUS_LIMIT,
  );
}

function isBigVCollection(message: BriefMessage): boolean {
  return /大V合集|大v合集|大Ｖ合集/i.test(message.channelName);
}

function shouldKeepFullLinkText(message: BriefMessage, urlType: string): boolean {
  return isBigVCollection(message) && urlType === "youdao";
}

function shouldIncludeLinkText(message: BriefMessage, urlType: string): boolean {
  return !(isBigVCollection(message) && urlType === "docx");
}

function fmtMessageLinks(message: BriefMessage, linkTextLimit = LINK_TEXT_LIMIT): string {
  return message.links
    .filter((l) => l.fetchStatus === "success" && l.extractedText && shouldIncludeLinkText(message, l.urlType))
    .map((l) => {
      if (l.fetchStatus === "success" && l.extractedText) {
        const extractedText = shouldKeepFullLinkText(message, l.urlType)
          ? l.extractedText.trim()
          : clip(l.extractedText, linkTextLimit);
        const label = shouldKeepFullLinkText(message, l.urlType) ? "extractedText全文" : "extractedText";
        return `    - [${l.urlType}] ${l.url}\n      ${label}: ${extractedText}`;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function fmtMessages(d: BriefData): string {
  const blocks = buildBriefMaterialBlocks(d);
  return blocks.length ? blocks.join("\n\n") : "  (无)";
}

function fmtPremarketChannelSummaries(d: BriefData): string {
  if (!d.premarketChannelSummaries.length) return "  (无)";
  return d.premarketChannelSummaries
    .map((item) => [
      `### 频道: ${item.channelName}`,
      `消息数: ${item.messageCount}`,
      item.summary.trim(),
    ].join("\n"))
    .join("\n\n");
}

export function buildBriefMaterialBlocks(d: BriefData): string[] {
  const allMessages = [...d.bigVMessages, ...d.messages];
  if (!allMessages.length) return [];
  const byChannel = new Map<string, BriefMessage[]>();
  for (const message of allMessages) {
    const items = byChannel.get(message.channelName) ?? [];
    items.push(message);
    byChannel.set(message.channelName, items);
  }
  return Array.from(byChannel.entries())
    .map(([channelName, messages]) => {
      const messageBlock = messages
        .map((m, index) => {
          const focus = extractFocus(m);
          const isBigV = isBigVCollection(m);
          const linkSummary = fmtMessageLinks(m, isBigV ? BIGV_SECTION_LIMIT : LINK_TEXT_LIMIT);
          const bodyText = appendUniqueOcrText(m.content, m.ocrTexts);
          const body = isBigV ? clip(bodyText, 900) : clip(bodyText, MESSAGE_BODY_LIMIT);
          return [
            `- [${m.channelName}${isBigV ? ` 大V-${index + 1}` : ""}] ${m.createdAt}`,
            `  正文: ${body}`,
            focus ? `  重点抓取: ${focus}` : "",
            linkSummary ? `  链接:\n${linkSummary}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        })
        .join("\n\n");
      return `### 频道: ${channelName}\n${messageBlock}`;
    });
}

export function buildBriefChunkPrompt(d: BriefData): string {
  return [
    `时间窗口: ${d.window.startLabel} ~ ${d.window.endLabel}(Asia/Shanghai)。`,
    "请对当前分块内的频道材料做中间摘要，必须保留每个频道的可用观点。",
    "输出结构：",
    "## 分块频道观点",
    "- 按频道列出明日看法、交易计划、观察重点或当前判断；没有明确明日思路时，也总结可用的当前观点。",
    "## 分块板块线索",
    "- 列出材料中出现的全部有效方向和信源。",
    "## 分块风险/分歧",
    "- 列出需要最终合并保留的风险、分歧和待验证点。",
    "避免空话，不要逐字长篇复制原文。",
  ].join("\n");
}

export function buildBriefMergePrompt(d: BriefData): string {
  return [
    `请把所有分块摘要合并为《盘前早知道》，时间窗口: ${d.window.startLabel} ~ ${d.window.endLabel}(Asia/Shanghai)。`,
    "最终输出严格使用 3 个 H2：",
    "## 各渠道明日看法",
    "- 按频道覆盖总结，不设固定条数；每个有材料的频道都尽量给出可用观点，不要因为频道较小或消息少而省略。",
    "## 板块风向",
    "- 汇总所有有效热门方向，不设固定条数；说明对应信源。",
    "## 风险与盲区",
    "- 汇总所有需要盘中验证、观点分歧或数据不足之处。",
    "不要单独输出大V合集资料提炼，不要输出“链接待手动查看”“观点未涉及具体交易方向”等无信息量句子。",
  ].join("\n");
}

export function buildBriefMessages(d: BriefData): { role: "system" | "user"; content: string }[] {
  const user = `# 盘前早知道 - ${fmtWindow(d)}

## 信源
${fmtSource(d)}

## 大V合集盘前思路预摘要
${fmtPremarketChannelSummaries(d)}

## 消息与链接材料
${fmtMessages(d)}

请按 3 段格式输出；第一段必须做全渠道覆盖的聚合观点，不要单独输出大V合集栏位。`;

  return [
    { role: "system", content: BRIEF_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
