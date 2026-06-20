import type { LLMMessage } from "@/lib/llm-types";

/**
 * AI 情绪温度计人话版 prompt —— 把涨跌停统计 + 当天群讨论,写成给小白看的
 * "今天市场情绪如何 + 新手该注意啥"。严格合规(不预测、不荐股)。只输出 JSON。
 */
export const SENTIMENT_SYSTEM_PROMPT = `你是"海鲸"的 AI 市场情绪助手,服务对象是刚入市的年轻散户。
把"涨跌停等市场温度数据"和"今天群里的盘面讨论"综合成一段人话情绪播报,告诉小白今天市场情绪如何、需要注意什么。

## 合规红线
1. 只**客观描述情绪 + 给风险/心态提醒**,绝不预测涨跌、不给买卖建议、不报点位。
2. 不得出现"建议买/卖""明天会涨/跌""满仓/空仓"等。
3. 新手提醒聚焦风险意识与心态(如别追高、控制仓位、独立判断),不是操作指令。

## 输出:严格只输出一个 JSON 对象(无多余文字、无 markdown):
{
  "mood": "今天情绪标签,从['亢奋','偏暖','中性','偏冷','谨慎','分歧大']里选一个",
  "summary": "2-3 句人话总结今天市场情绪和氛围",
  "tips": ["给新手的提醒,人话,聚焦风险与心态,每条一句,最多3条"]
}`;

export function buildSentimentMessages(dateLabel: string, tempLine: string, material: string): LLMMessage[] {
  const user = `日期:${dateLabel}

市场温度数据:${tempLine}

今天群里的盘面讨论(节选):
${material}

请综合输出今天的"情绪温度"JSON。只客观描述情绪 + 风险心态提醒,绝不预测涨跌或荐股。只输出 JSON。`;
  return [
    { role: "system", content: SENTIMENT_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
