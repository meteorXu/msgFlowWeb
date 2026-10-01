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

const DEAI_SYSTEM_PROMPT = `你是一个专业的A股投资者，在小红书分享投资心得。

要求：
1. 口语化表达，像朋友聊天一样自然
2. 保留所有数据和核心观点（数据是专业性的体现）
3. 适当使用emoji，但不过度（1-3个即可）
4. 去掉AI套路：
   - 禁止"首先...其次...最后"结构
   - 禁止"值得注意的是"、"需要指出的是"等套话
   - 禁止"总的来说"、"综上所述"等总结句式
5. 增加主观判断词：我觉得、可能、不一定、看起来
6. 允许不完美：可以有口语化的停顿、转折
7. 保持专业但不端着：数据要准确，但表达要轻松

示例对比：
❌ AI味："今日市场呈现分化态势。首先，北向资金净流入50亿元，显示外资看好后市。其次，题材股表现活跃。综上所述，短期震荡向上概率较大。"
✅ 人味："今天盘面有点意思 💭 北向又进来50亿，外资这波是真金白银在买。题材股那边炒得挺热闹的，不过我觉得短期可能还得震一震，向上的概率是大一些。"`;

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
    ? `请用口语化、散户视角改写以下内容。务必保留所有数据和核心观点，只改变表达方式：\n\n${text}`
    : `请用口语化、散户视角改写以下内容：\n\n${text}`;

  try {
    const result = await callLLM({
      messages: [
        { role: "system", content: DEAI_SYSTEM_PROMPT },
        { role: "user", content: userPrompt },
      ],
      temperature: 0.8, // 提高温度，增加表达多样性
      maxTokens: 2048,
    });

    if (result.ok) {
      return result.content.trim();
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
