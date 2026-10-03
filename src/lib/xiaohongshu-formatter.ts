/**
 * xiaohongshu-formatter.ts - 小红书内容格式化模块
 *
 * 功能：
 * 1. 去AI味改写（口语化、emoji、去套路句式）
 * 2. 生成话题标签
 * 3. 添加引流文案
 * 4. 适配小红书风格
 */

import { callLLM } from "@/lib/llm";
import { logInfo, logError } from "@/lib/server-log";

interface XiaohongshuFormatOptions {
  title: string;
  content: string;
  contentType?: "stock" | "recap" | "theme" | "sentiment" | "digest" | "kol-compare";
  /** 是否保留数据（默认 true，数据点是核心价值） */
  keepData?: boolean;
}

interface XiaohongshuFormatResult {
  /** 去AI味后的标题 */
  title: string;
  /** 去AI味后的正文 */
  content: string;
  /** 话题标签（带#） */
  hashtags: string[];
  /** 引流文案 */
  ctaText: string;
  /** 完整可复制文本（正文 + 标签 + 引流） */
  fullText: string;
}

const DEAI_SYSTEM_PROMPT = `你是一个资深A股投资者，正在小红书发投资笔记。

【核心任务】
直接输出改写后的内容，不要有任何前缀、解释或对话。

【改写要求】
1. 口语化：像朋友聊天，不要像写报告
2. 保留数据：所有数字、股票名、指标必须保留（这是专业性体现）
3. 去套路：
   - ❌ "首先、其次、最后"
   - ❌ "值得注意的是、需要指出的是"
   - ❌ "总的来说、综上所述"
   - ❌ "让我们、我们可以看到"
4. 加主观：多用"我觉得、可能、不一定、看起来、感觉"
5. emoji：适当用1-2个，别太多
6. 不完美：允许口语停顿、转折、不完整句

【输出格式】
直接输出改写内容，不要：
- ❌ "当然！让我帮你改写..."
- ❌ "好的，这是改写后的内容："
- ❌ "以下是改写版本："
- ✅ 直接开始改写后的第一句话

【示例】
输入："今日市场呈现分化态势。北向资金净流入50亿元，显示外资看好后市。题材股表现活跃，建议关注。"
输出："今天盘面有点意思 💭 北向又进来50亿，外资是真金白银在买。题材股炒得挺热闹，可能有机会，但我觉得还得看后面几天。"

记住：直接输出改写内容，不要任何前缀或解释！`;

const HASHTAG_SYSTEM_PROMPT = `生成3-5个适合小红书的话题标签。

要求：
1. 标签要热门、相关性强
2. 包含行业标签（如 #A股、#投资笔记）
3. 包含内容标签（根据具体内容）
4. 避免过度营销的标签

输出格式：只输出标签，每行一个，带 # 号
示例：
#A股
#投资笔记
#盘后复盘`;

const CTA_TEMPLATES: Record<string, string> = {
  stock: "想看更多专业大V对这只票的实时观点？",
  recap: "完整复盘 & 12位大V明日策略",
  theme: "更多题材深度解读 & 大V实时观点",
  sentiment: "12位大V的市场判断 & 实时策略",
  digest: "订阅12个付费群，一站式获取专业情报",
  "kol-compare": "查看12位大V的完整观点碰撞",
};

/**
 * 去AI味改写
 */
async function deAIRewrite(text: string, keepData: boolean): Promise<string> {
  const userPrompt = keepData
    ? `改写下面这段，保留所有数据：\n\n${text}`
    : `改写下面这段：\n\n${text}`;

  try {
    const result = await callLLM({
      messages: [
        { role: "system", content: DEAI_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.8, // 提高温度，增加表达多样性
      maxTokens: 2048,
      purpose: "xiaohongshu_deai",
    });

    if (result.ok) {
      let cleaned = result.content.trim();

      // 移除LLM可能加的前缀（即使prompt说了不要，有些模型还是会加）
      const unwantedPrefixes = [
        /^(好的|当然|没问题|可以|让我)[！!，,。.\s]*/,
        /^(以下是|这是|改写后的?)[：:：\s]*/,
        /^(让我来?帮?你?改写.{0,20}?)[：:。.\s]*/,
      ];

      for (const pattern of unwantedPrefixes) {
        cleaned = cleaned.replace(pattern, "");
      }

      return cleaned.trim();
    }

    logError("xiaohongshu_formatter", "deai_rewrite_failed", {
      error: result.error,
      provider: result.provider,
    });
    // fallback: 返回原文
    return text;
  } catch (error) {
    logError("xiaohongshu_formatter", "deai_rewrite_exception", {
      error: error instanceof Error ? error.message : String(error),
    });
    return text;
  }
}

/**
 * 生成话题标签
 */
async function generateHashtags(title: string, content: string): Promise<string[]> {
  const userPrompt = `根据以下标题和内容生成3-5个小红书话题标签：

标题：${title}
内容：${content.slice(0, 500)}...`;

  try {
    const result = await callLLM({
      messages: [
        { role: "system", content: HASHTAG_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.7,
      maxTokens: 200,
    });

    if (result.ok) {
      const tags = result.content
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("#"))
        .slice(0, 5);

      // 确保至少有基础标签
      if (tags.length === 0) {
        return ["#A股", "#投资笔记", "#股市分析"];
      }

      return tags;
    }

    logError("xiaohongshu_formatter", "hashtag_generation_failed", {
      error: result.error,
      provider: result.provider,
    });
    // fallback: 返回默认标签
    return ["#A股", "#投资笔记", "#股市分析"];
  } catch (error) {
    logError("xiaohongshu_formatter", "hashtag_generation_exception", {
      error: error instanceof Error ? error.message : String(error),
    });
    return ["#A股", "#投资笔记", "#股市分析"];
  }
}

/**
 * 获取引流文案
 */
function getCTA(contentType?: string): string {
  const template = CTA_TEMPLATES[contentType || "digest"] || CTA_TEMPLATES.digest;
  return `\n\n---\n💡 ${template}\n👉 海鲸智库 · 专业A股信源聚合`;
}

/**
 * 格式化内容为小红书风格
 */
export async function formatForXiaohongshu(
  options: XiaohongshuFormatOptions
): Promise<XiaohongshuFormatResult> {
  const { title, content, contentType, keepData = true } = options;

  logInfo("xiaohongshu_formatter", "format_start", {
    contentType,
    titleLength: title.length,
    contentLength: content.length,
  });

  // 1. 去AI味改写标题
  const rewrittenTitle = await deAIRewrite(title, true);

  // 2. 去AI味改写正文
  const rewrittenContent = await deAIRewrite(content, keepData);

  // 3. 生成话题标签
  const hashtags = await generateHashtags(rewrittenTitle, rewrittenContent);

  // 4. 获取引流文案
  const ctaText = getCTA(contentType);

  // 5. 组装完整文本
  const fullText = `${rewrittenTitle}\n\n${rewrittenContent}\n\n${hashtags.join(" ")}${ctaText}`;

  logInfo("xiaohongshu_formatter", "format_complete", {
    contentType,
    hashtagCount: hashtags.length,
    fullTextLength: fullText.length,
  });

  return {
    title: rewrittenTitle,
    content: rewrittenContent,
    hashtags,
    ctaText,
    fullText,
  };
}

/**
 * 快速版本：仅去AI味，不生成标签（节省LLM调用）
 */
export async function quickDeAI(text: string, keepData = true): Promise<string> {
  return deAIRewrite(text, keepData);
}
