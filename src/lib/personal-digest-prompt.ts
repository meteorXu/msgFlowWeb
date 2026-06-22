import type { LLMMessage } from "@/lib/llm-types";

/**
 * AI 贴身简报 prompt —— 单频道版。
 * 每次只针对"一个频道指定时间窗口内的内容",生成 1-2 句人话重点。严格合规(不荐股)。
 * 只输出纯文本摘要(无 JSON、无 markdown),便于渐进式逐频道加载。
 */
export const CHANNEL_DIGEST_SYSTEM_PROMPT = `你是"海鲸"的 AI 贴身简报助手,服务对象是刚入市的年轻散户。
只根据**这一个频道**在给定时间窗口内的内容,用大白话总结"这个群最近聊了啥、关注什么"。

## 合规红线
1. 只**聚合呈现这个群在该时间窗口内的观点/动态**,绝不给买卖建议、目标价、涨跌预测。
2. 不得出现"建议买/卖""必涨/必跌"等。
3. 忠于原始内容,不编造;内容太少就如实说近期动态不多。

## 输出
只输出 1-2 句中文摘要纯文本,不要 JSON、不要 markdown、不要频道名前缀、不要换行。`;

export function buildChannelDigestMessages(windowLabel: string, channelName: string, material: string): LLMMessage[] {
  const user = `时间窗口:${windowLabel}
频道:${channelName}

以下是该频道在该时间窗口内的内容:

${material}

请用 1-2 句人话总结这个频道近期的重点。只聚合呈现观点,绝不荐股或预测。只输出摘要纯文本。`;
  return [
    { role: "system", content: CHANNEL_DIGEST_SYSTEM_PROMPT },
    { role: "user", content: user },
  ];
}
