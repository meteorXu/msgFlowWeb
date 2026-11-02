import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import { cachedJson } from "@/lib/cache";
import { excludeNewsWhere } from "@/lib/channel-category";

const INVESTMENT_STYLE_PROMPT = `请根据以下投资策略频道的最近50条消息内容，提炼出该频道的核心投资风格。

要求：
1. 只输出一个4-6字的标签，如"短线游资"、"中长线价值"、"题材追踪"、"宏观策略"、"量化交易"、"板块轮动"等
2. 标签要精准反映频道的主要投资方向和时间周期
3. 如果频道消息较少或无明显风格，输出"综合策略"

消息内容：
{messages}

投资风格标签：`;

/**
 * 分析频道投资风格并更新到数据库
 */
export async function analyzeChannelInvestmentStyle(channelId: string): Promise<string | null> {
  const cacheKey = `channel:investment_style:${channelId}`;

  return cachedJson(cacheKey, 7 * 24 * 3600, async () => {
    try {
      // 获取最近50条有内容的消息
      const messages = await prisma.message.findMany({
        where: {
          channelId,
          content: { not: null as unknown as string },
        },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { content: true, createdAt: true },
      });

      if (messages.length < 10) {
        // 消息太少，无法分析
        return null;
      }

      // 拼接消息内容
      const messagesText = messages
        .map((m, idx) => `${idx + 1}. ${m.content}`)
        .join("\n");

      const prompt = INVESTMENT_STYLE_PROMPT.replace("{messages}", messagesText);

      // 调用LLM分析
      const llmResult = await callLLM({
        messages: [{ role: "user", content: prompt }],
        model: "gpt-4o-mini",
        maxTokens: 50,
        timeoutMs: 15000,
      });

      if (!llmResult.ok) {
        console.error(`LLM call failed for channel ${channelId}:`, llmResult.error);
        return null;
      }

      const style = llmResult.content.trim();

      if (!style || style === "综合策略") {
        return null;
      }

      // 更新到数据库
      await prisma.channel.update({
        where: { id: channelId },
        data: { investmentStyle: style },
      });

      return style;
    } catch (error) {
      console.error(`Failed to analyze investment style for channel ${channelId}:`, error);
      return null;
    }
  });
}

/**
 * 批量分析所有频道的投资风格
 */
export async function analyzeAllChannelsInvestmentStyle(): Promise<void> {
  const channels = await prisma.channel.findMany({
    where: {
      isActive: true,
      isListed: true,
      ...excludeNewsWhere,
      investmentStyle: null, // 只分析尚未分析过的
    },
    select: { id: true, name: true },
  });

  console.log(`Found ${channels.length} channels to analyze`);

  for (const channel of channels) {
    console.log(`Analyzing ${channel.name}...`);
    const style = await analyzeChannelInvestmentStyle(channel.id);
    if (style) {
      console.log(`  ✓ ${channel.name}: ${style}`);
    } else {
      console.log(`  - ${channel.name}: insufficient data`);
    }
    // 避免频繁调用LLM
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  console.log("All channels analyzed");
}
