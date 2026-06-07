import type { BriefData, BriefMessage } from "./brief-data";

const SYSTEM_PROMPT = `你是“海鲸”的早盘 AI 助手。海鲸聚合多个一线 KOL 和机构飞书群消息，你每天 09:00(Asia/Shanghai)为订阅用户生成一份《盘前早知道》。

## 写作目标
让 A 股用户在开盘前快速知道今天重点看什么：有判断、有取舍、有结构，不做新闻堆砌。

## 输出格式
严格 Markdown，按以下 4 段输出，每段使用 H2：

### ## 今日核心思路
- 提炼 3-5 条大家对即将到来的交易日的主要看法，按重要性排序
- 每条 1-2 句话，标注来源频道名
- 不要逐字复制长段原消息

### ## 板块风向
- 不使用词云
- 只基于消息正文、重点抓取字段、docx/有道云链接提取文本，总结 2-4 个热门方向
- 每个方向说明为什么值得关注，以及来自哪些消息源

### ## 大V合集资料提炼
- 大V合集全文材料是强约束信源：每条有效文字信息都必须在本段或前两段中被归纳引用
- 本段必须逐条覆盖“大V合集全文材料”中的每条“大V-N”，保留原始首行/标题；如果某条不是交易观点，也要简述为更新状态
- 不要把大V合集材料只合并进其他来源后省略原始标题
- 大V合集中的 docx / youdao 链接如果抓取成功，会以 extractedText 形式提供；把这些提取文本当作链接正文总结
- 大V合集链接内容优先提炼交易日观点、板块方向、观察条件和风险点
- 抓取失败、跳过或需要密码的链接，用一句“X 条链接待手动查看”带过
- 不要粘贴原文档超过 50 字的片段

### ## 风险与盲区
- 点出 1-2 个当前数据不足或需要盘中再验证的地方
- 不预测具体涨跌点位

## 盘前思路抽取规则
1. 大成路频道：重点参考“明日思路”之后的内容。
2. 大师兄频道：重点参考“盘前思路”之后的内容。
3. 其他频道：如果消息中出现“盘前思路”“明日思路”“今日思路”“明日计划”等类似段落，也要优先总结其中对即将到来的交易日的交易计划、观察重点和观点。

## 合规边界
1. 不输出引流水印、微信号、加群信息。
2. 不编造消息里没有出现的股票、板块或价格。
3. 不写“必涨/必跌”等绝对化措辞。
4. 不给出具体收益率、胜率或保证性判断。`;

const MESSAGE_BODY_LIMIT = 320;
const MESSAGE_SECTION_LIMIT = 80_000;
const BIGV_SECTION_LIMIT = 120_000;
const LINK_TEXT_LIMIT = 1_200;
const FOCUS_LIMIT = 900;

function fmtWindow(d: BriefData): string {
  return `时间窗口: ${d.window.startLabel} ~ ${d.window.endLabel}(Asia/Shanghai)`;
}

function fmtSource(d: BriefData): string {
  const { channelCount, channelNames, messageCount, excludedChannelNames } = d.source;
  const list = channelNames.length ? channelNames.join("、") : "(无)";
  const excluded = excludedChannelNames.length ? `, 排除: ${excludedChannelNames.join("、")}` : "";
  return `共 ${channelCount} 个频道(${list})${excluded}; 本窗口内 ${messageCount} 条消息，按 createdAt 倒序，最多 200 条。`;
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

function extractFocus(message: BriefMessage): string {
  const channelName = message.channelName;
  if (channelName.includes("大成路")) {
    return clip(findAfterKeyword(message.content, ["明日思路"]), FOCUS_LIMIT);
  }
  if (channelName.includes("大师兄")) {
    return clip(findAfterKeyword(message.content, ["盘前思路"]), FOCUS_LIMIT);
  }
  return clip(
    findAfterKeyword(message.content, ["盘前思路", "明日思路", "今日思路", "明日计划", "今日计划"]),
    FOCUS_LIMIT,
  );
}

function isBigVCollection(message: BriefMessage): boolean {
  return /大V合集|大v合集|大Ｖ合集/i.test(message.channelName);
}

function shouldKeepFullLinkText(message: BriefMessage, urlType: string): boolean {
  return isBigVCollection(message) && (urlType === "docx" || urlType === "youdao");
}

function fmtMessageLinks(message: BriefMessage, linkTextLimit = LINK_TEXT_LIMIT): string {
  return message.links
    .map((l) => {
      if (l.fetchStatus === "success" && l.extractedText) {
        const extractedText = shouldKeepFullLinkText(message, l.urlType)
          ? l.extractedText.trim()
          : clip(l.extractedText, linkTextLimit);
        const label = shouldKeepFullLinkText(message, l.urlType) ? "extractedText全文" : "extractedText";
        return `    - [${l.urlType}] ${l.url}\n      ${label}: ${extractedText}`;
      }
      return `    - [${l.urlType}] ${l.url} (${l.fetchStatus})`;
    })
    .join("\n");
}

function fmtBigVMessages(d: BriefData): string {
  if (!d.bigVMessages.length) return "  (无)";
  const block = d.bigVMessages
    .map((m, index) => {
      const linkSummary = fmtMessageLinks(m, BIGV_SECTION_LIMIT);
      return [
        `- 大V-${index + 1} [${m.channelName}] ${m.createdAt}`,
        `  正文全文: ${m.content.trim()}`,
        linkSummary ? `  链接:\n${linkSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
  return block.length > BIGV_SECTION_LIMIT
    ? `${block.slice(0, BIGV_SECTION_LIMIT)}\n...大V合集后续材料因长度限制省略`
    : block;
}

function fmtMessages(d: BriefData): string {
  if (!d.messages.length) return "  (无)";
  const block = d.messages
    .map((m) => {
      const focus = extractFocus(m);
      const linkSummary = fmtMessageLinks(m);
      const body = clip(m.content, MESSAGE_BODY_LIMIT);
      return [
        `- [${m.channelName}] ${m.createdAt}`,
        `  正文: ${body}`,
        focus ? `  重点抓取: ${focus}` : "",
        linkSummary ? `  链接:\n${linkSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");
  return block.length > MESSAGE_SECTION_LIMIT
    ? `${block.slice(0, MESSAGE_SECTION_LIMIT)}\n...后续消息省略`
    : block;
}

export function buildBriefMessages(d: BriefData): { role: "system" | "user"; content: string }[] {
  const user = `# 盘前早知道 - ${fmtWindow(d)}

## 信源
${fmtSource(d)}

## 大V合集全文材料
${fmtBigVMessages(d)}

## 消息与链接材料
${fmtMessages(d)}

请按 4 段格式输出。`;

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
