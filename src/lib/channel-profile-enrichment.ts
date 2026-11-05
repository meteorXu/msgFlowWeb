import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";

/**
 * 频道资料补齐：描述 / 投资风格标签 / 图标。
 *
 * 为什么需要它 —— 分档拉取之前，频道的元数据是不齐的：
 * 99 个频道里有一批没有描述、没有图标、投资风格标签也是空的。
 * 而"这个频道有多急"（档位）要靠人工判断，元数据不齐就没法分档。
 *
 * 这个模块是**可续跑**的：每次只处理 batchSize 个还缺资料的频道，
 * 补完就返回，剩下的一次再补。这样单次请求不会跑几分钟，
 * 也不需要引入任务队列。
 */

const PROFILE_PROMPT = `请根据以下投资频道的最近消息，为这个频道写一份资料。

要求：
1. description：一句话（不超过 30 字）说明这个频道在做什么、什么内容风格。不要用"这是一个..."开头。
2. style：4-6 字的投资风格标签，如"短线游资"、"中长线价值"、"题材追踪"、"宏观策略"、"量化交易"、"板块轮动"、"打板接力"、"基本面研究"等。
3. 消息太少或看不出风格时，style 输出"综合策略"。

只输出 JSON，不要任何解释文字：
{"description": "...", "style": "..."}

频道名：{name}

消息内容：
{messages}`;

/** 按分类给出的默认图标 —— 图标是装饰性的，用确定性规则比让模型乱选稳。 */
const ICON_BY_CATEGORY: Record<string, string> = {
  news: "📰",
  research: "📑",
  macro: "🌏",
  kol: "📊",
};

export type EnrichResult = {
  channelId: string;
  name: string;
  description: string | null;
  style: string | null;
  icon: string | null;
  skipped?: string;
};

function parseProfileJson(raw: string): { description?: string; style?: string } {
  const text = raw.trim();
  // 模型有时会裹一层 ```json ... ```，先剥掉。
  const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return {};
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return {
      description: typeof parsed.description === "string" ? parsed.description.trim() : undefined,
      style: typeof parsed.style === "string" ? parsed.style.trim() : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * 补齐一批频道的资料。
 *
 * 只处理"描述为空"的频道 —— 已经补过的不会重复烧 LLM。
 */
export async function enrichChannelProfiles(batchSize = 5): Promise<{
  processed: number;
  remaining: number;
  results: EnrichResult[];
}> {
  const channels = await prisma.channel.findMany({
    where: { isActive: true, OR: [{ description: null }, { description: "" }] },
    orderBy: { weight: "desc" },
    take: Math.max(1, Math.min(20, batchSize)),
    select: {
      id: true,
      name: true,
      category: true,
      icon: true,
      investmentStyle: true,
      messages: {
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { content: true },
      },
    },
  });

  const remaining = await prisma.channel.count({
    where: { isActive: true, OR: [{ description: null }, { description: "" }] },
  });

  const results: EnrichResult[] = [];

  for (const channel of channels) {
    const texts = channel.messages
      .map((m) => (m.content || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 30);

    if (texts.length < 3) {
      results.push({
        channelId: channel.id,
        name: channel.name,
        description: null,
        style: null,
        icon: null,
        skipped: "消息太少，无法分析",
      });
      continue;
    }

    let description: string | undefined;
    let style: string | undefined;

    try {
      const llmResult = await callLLM({
        messages: [
          {
            role: "user",
            content: PROFILE_PROMPT.replace("{name}", channel.name).replace(
              "{messages}",
              texts.map((text, index) => `${index + 1}. ${text.slice(0, 300)}`).join("\n"),
            ),
          },
        ],
        maxTokens: 200,
        timeoutMs: 30000,
        purpose: "channel-profile-enrichment",
      });

      if (llmResult.ok) {
        const parsed = parseProfileJson(llmResult.content);
        description = parsed.description;
        style = parsed.style && parsed.style !== "综合策略" ? parsed.style : undefined;
      } else {
        console.error(`[channel-enrich] LLM failed for ${channel.name}:`, llmResult.error);
      }
    } catch (error) {
      console.error(`[channel-enrich] LLM threw for ${channel.name}:`, error);
    }

    const icon =
      channel.icon ||
      (channel.category ? ICON_BY_CATEGORY[channel.category] : undefined) ||
      "📢";

    const data: Record<string, string> = {};
    if (description) data.description = description.slice(0, 60);
    if (icon) data.icon = icon;
    if (style && !channel.investmentStyle) data.investmentStyle = style;

    if (Object.keys(data).length > 0) {
      await prisma.channel.update({ where: { id: channel.id }, data });
    }

    results.push({
      channelId: channel.id,
      name: channel.name,
      description: data.description ?? null,
      style: data.investmentStyle ?? null,
      icon: data.icon ?? null,
    });
  }

  return { processed: results.length, remaining: Math.max(0, remaining - results.length), results };
}
