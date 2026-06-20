import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { gatherTodayMaterial } from "@/lib/today-material";
import { buildAskMessages } from "@/lib/ask-haijing-prompt";

/**
 * 问海鲸 —— 轻量 RAG 问答(关键词检索 + LLM 作答,不依赖向量库)。
 *   从问题里抽关键词 → 全文检索近期相关讨论(+ 少量大盘背景)→ LLM 人话作答(注明来源)。
 * 合规:只转述观点 + 风险提醒,绝不荐股;答案附固定免责。
 */
export const ASK_DISCLAIMER =
  "海鲸的回答仅聚合呈现各 KOL / 机构公开观点,不构成任何投资建议。市场有风险,决策需独立判断。";

export interface AskAnswer {
  question: string;
  answer: string;
  sources: string[];
  grounded: boolean;
  disclaimer: string;
}

const STOP = [
  "怎么样", "怎么看", "怎样", "为什么", "为啥", "如何", "可以", "能不能", "值得", "现在",
  "今天", "明天", "最近", "这个", "那个", "还能", "加仓", "减仓", "买入", "卖出", "目标",
  "吗", "呢", "啊", "的", "了", "吧", "么", "买", "卖", "拿", "啥", "请问", "一下",
];

function extractKeywords(q: string): string[] {
  let s = q.replace(/[，。？！、,.?!~:：;；\s]+/g, " ");
  for (const w of STOP) s = s.split(w).join(" ");
  const seen = new Set<string>();
  return s
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !seen.has(t) && (seen.add(t), true))
    .slice(0, 5);
}

async function retrieve(question: string): Promise<string> {
  const keywords = extractKeywords(question);
  let lines: string[] = [];
  if (keywords.length > 0) {
    const start = new Date(Date.now() - 5 * 24 * 3600_000);
    const rows = await prisma.message.findMany({
      where: {
        createdAt: { gte: start },
        channel: { isActive: true, isListed: true },
        OR: keywords.flatMap((k) => [
          { content: { contains: k, mode: "insensitive" as const } },
          { imagesList: { some: { ocrText: { contains: k, mode: "insensitive" as const } } } },
        ]),
      },
      orderBy: { createdAt: "desc" },
      take: 45,
      select: {
        content: true,
        channel: { select: { name: true } },
        imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
      },
    });
    lines = rows
      .map((r) => {
        const text = appendUniqueOcrText(r.content, r.imagesList.map((i) => i.ocrText).filter((t): t is string => Boolean(t)))
          .replace(/\s+/g, " ")
          .trim();
        return text ? `〔${r.channel.name}〕${text.slice(0, 240)}` : "";
      })
      .filter(Boolean);
  }
  // 补一点大盘背景,帮助回答泛市场问题。
  if (lines.length < 8) {
    const bg = await gatherTodayMaterial({ max: 25, perMsgLen: 180 });
    lines = lines.concat(bg.material.split("\n")).filter(Boolean);
  }
  return lines.slice(0, 50).join("\n");
}

function fallback(question: string, answer: string, grounded = false): AskAnswer {
  return { question, answer, sources: [], grounded, disclaimer: ASK_DISCLAIMER };
}

async function answerOnce(question: string): Promise<AskAnswer> {
  const material = await retrieve(question);
  const llm = await callLLM({
    messages: buildAskMessages(question, material),
    purpose: "ask_haijing",
    maxTokens: 900,
    temperature: 0.4,
  });
  if (!llm.ok) return fallback(question, "海鲸暂时答不上来(AI 服务繁忙),请稍后再问。");

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return fallback(question, raw.trim().slice(0, 600) || "海鲸暂时没有合适的回答。");
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return fallback(question, "海鲸暂时没有合适的回答。");
  }
  return {
    question,
    answer: String(obj.answer ?? "").replace(/\s+/g, " ").trim() || "目前群里相关讨论较少,海鲸暂时给不出有把握的回答。",
    sources: Array.isArray(obj.sources)
      ? obj.sources.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 5)
      : [],
    grounded: obj.grounded === true,
    disclaimer: ASK_DISCLAIMER,
  };
}

export async function askHaijing(question: string): Promise<AskAnswer> {
  const q = String(question ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (q.length < 2) return fallback(q, "问题太短啦,换个具体点的问法试试。");
  // 同一问题短时间内缓存,省 LLM(成功才缓存)。
  const hourBucket = new Date().toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:ask:v1:${hourBucket}:${q}`, 30 * 60, async () => {
      const r = await answerOnce(q);
      if (!r.grounded && !r.answer) throw new Error("ask_soft_fail");
      return r;
    });
  } catch {
    return answerOnce(q);
  }
}
