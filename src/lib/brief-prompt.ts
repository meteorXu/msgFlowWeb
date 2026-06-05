/**
 * brief-prompt.ts - 早盘一页纸的 prompt 模板。
 *
 * 翻译/借鉴 equity-research.morning-note skill:
 *   - system:定义海鲸人设 + 输出结构(Markdown 5 段)+ 合规边界
 *   - user:把 brief-data 序列化喂给模型
 *
 * 关键约束(plan §4 G 合规):
 *   - 不可逐字复制 30 字以上付费群原文
 *   - 不可给 KOL 准确率/预测率数字
 *   - 不可绕过 sync_config 的全局水印过滤(数据源已过滤)
 *   - 不可出现"防断更+微信"等水印
 */

import type { BriefData } from "./brief-data";

const SYSTEM_PROMPT = `你是「海鲸」的早盘 AI 助手。海鲸是一个聚合多个一线 KOL 飞书群消息的 A 股散户信息工具,你每天 09:30(Asia/Shanghai)为订阅用户生成一份「早盘一页纸」。

## 写作目标
让一个 A 股散户在开盘前 30 秒内知道"今天要重点看什么"——不是新闻汇编,是有判断、有取舍、有结构。

## 输出格式(严格 Markdown,不要任何开场白)
按以下 5 段输出,每段用 H2(\`##\`)做标题:

### ## 大盘温度
- 用 1-2 句话点出昨收情绪(根据"上涨家数 / 下跌家数"判断偏多/偏空/震荡)
- 如有"涨停 ≥ 5% 家数"也可点到
- 不要罗列原始数字,只给判断

### ## 今日看点
- 列 3-5 条最重要的观点或事件,按重要性排序
- 每条 1-2 句话,**概括**而非引用,不要逐字复制原消息超过 30 字
- 标注来源群名(如"复盘哥 提示..."),不标具体发布时间

### ## 板块风向
- 基于词云 top10 + 消息里的标的提及,识别出 2-4 个热门板块
- 每板块 1 句话说明为什么热(消息源是哪些)

### ## 链接摘要
- 把抓取到的有道云 / docx 链接的提取文本用 1-2 句话总结成"X 份资料主题:..."
- 如果链接抓取失败/需要密码,用一句"X 条链接待手动查看"带过
- 不要贴原文档任何超过 50 字的片段

### ## 风险与盲区
- 点出 1-2 个当前数据不足 / 需要盘中再判断的地方
- 不预测具体涨跌点位

## 合规铁律
1. **可原文引用**:海鲸用户订阅的就是原文,模型可以直接复制关键消息原句(必要时整段照搬),不要做无谓的改写或概括
2. **不给准确率**:不可出现"KOL 历史准确率 X%""某大佬预测胜率"等表述
3. **不输出水印**:「防断更+微信」 / 「小植物」 / 「prp7878」 等引流水印不可出现在 brief 里(数据源已过滤,但输出侧也要注意)
4. **不编造标的**:消息里没提到的股票/板块不要写出来
5. **不预测点位**:不写"目标价 XX 元""支撑位 XX"等具体数字预测

## 文风
- 中文,口语化但克制
- 不卖弄、不煽情、不"必涨/必跌"等绝对化措辞
- 适度用"关注""留意""盘中观察"等中性表达
`;

function fmtWindow(d: BriefData): string {
  return `时间窗:${d.window.startLabel} ~ ${d.window.endLabel}(Asia/Shanghai)`;
}

function fmtSource(d: BriefData): string {
  const { channelCount, channelNames, messageCount, excludedChannelNames } = d.source;
  const list = channelNames.length
    ? channelNames.join("、")
    : "(无)";
  const excluded = excludedChannelNames.length
    ? `, 排除:${excludedChannelNames.join("、")}`
    : "";
  return `  共 ${channelCount} 个频道(${list})${excluded};本窗内落地 ${messageCount} 条消息(按 createdAt 倒序,最多 200 条)`;
}

/**
 * 消息主体序列化:
 *   - 每条消息正文截断到 200 字(原 500)以控制 prompt 体积
 *   - 链接抓取成功的 docx/有道云 摘要带 200 字片段
 *   - 整体再截断到 18000 字(原 4000),因为现在源是全频道
 */
const MESSAGE_BODY_LIMIT = 200;
const MESSAGE_SECTION_LIMIT = 18_000;

function fmtMessages(d: BriefData): string {
  if (!d.messages.length) return "  (无)";
  const block = d.messages
    .map((m) => {
      const linkSummary = m.links
        .map((l) => {
          if (l.fetchStatus === "success" && l.extractedText) {
            const snippet = l.extractedText.slice(0, 200);
            return `    - [${l.urlType}] ${l.url}\n      摘要:${snippet}…`;
          }
          return `    - [${l.urlType}] ${l.url} (${l.fetchStatus})`;
        })
        .join("\n");
      const body = m.content.length > MESSAGE_BODY_LIMIT
        ? m.content.slice(0, MESSAGE_BODY_LIMIT) + "…"
        : m.content;
      return `- [${m.channelName}] ${m.createdAt}\n  ${body}${linkSummary ? "\n" + linkSummary : ""}`;
    })
    .join("\n\n");
  return block.length > MESSAGE_SECTION_LIMIT
    ? block.slice(0, MESSAGE_SECTION_LIMIT) + "\n…(后续消息省略)"
    : block;
}

function fmtWordCloud(d: BriefData): string {
  if (!d.wordCloud.length) return "  (无)";
  return d.wordCloud.map((w) => `${w.word}(${w.count})`).join(" / ");
}

function fmtTemperature(d: BriefData): string {
  if (!d.temperature.summary) return "  (无昨收温度数据)";
  return `  ${d.temperature.summary}`;
}

function fmtTopPaths(d: BriefData): string {
  if (!d.topPaths.length) return "  (无)";
  return d.topPaths.map((p) => `${p.path}(${p.events} 次)`).join(", ");
}

export function buildBriefMessages(d: BriefData): { role: "system" | "user"; content: string }[] {
  const user = `# 早盘一页纸 — ${fmtWindow(d)}

## 信源
${fmtSource(d)}

${fmtMessages(d)}

## 辅助数据
- 词云 top10:${fmtWordCloud(d)}
- 大盘昨收温度:${fmtTemperature(d)}
- 上一交易日用户最爱访问:${fmtTopPaths(d)}

请按 5 段格式输出:`;

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
