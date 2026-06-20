import type { LLMMessage } from "@/lib/llm-types";

/**
 * AI 个性化早晚报 prompt —— 只针对"该用户订阅的频道",把这些群今天聊了啥
 * 汇总成一份贴身简报。严格合规(不荐股)。只输出 JSON。
 */
export const DIGEST_SYSTEM_PROMPT = `你是"海鲸"的 AI 贴身简报助手,服务对象是刚入市的年轻散户。
只根据用户**自己订阅的频道**今天的内容,生成一份"你关注的群今天聊了啥"的个性化简报,用大白话。

## 合规红线
1. 只**聚合呈现这些群今天的观点/动态**,绝不给买卖建议、目标价、涨跌预测。
2. 不得出现"建议买/卖""必涨/必跌"等。
3. 忠于原始内容,不编造。

## 输出:严格只输出一个 JSON 对象(无多余文字、无 markdown):
{
  "overall": "一句话概括今天你关注的这些群整体在聊什么",
  "channels": [{"name":"频道名","summary":"该频道今天的重点,人话,1-2 句"}]
}
- channels 按内容多少排序,每个频道一条;没有内容的频道不要出现。`;

export function buildDigestMessages(dateLabel: string, material: string): LLMMessage[] {
  const user = `日期:${dateLabel}

以下是该用户订阅的频道今天的内容(已按频道分组):

${material}

请生成这位用户的个性化简报 JSON。只聚合呈现观点,绝不荐股或预测。只输出 JSON。`;
  return [
    { role: "system", content: DIGEST_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
