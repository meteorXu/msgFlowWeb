import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { quickDeAI } from "@/lib/xiaohongshu-formatter";

/**
 * KOL观点对比 - 编排层
 * 获取用户订阅的所有频道，提取今日核心观点，AI对比分析
 */

export const KOL_COMPARE_DISCLAIMER =
  "本卡仅聚合对比各KOL的公开观点，不构成任何投资建议。观点仅供参考，市场有风险，决策需独立判断。";

export interface KolView {
  channelName: string;
  coreView: string;
  attitude: "乐观" | "谨慎" | "中性" | "看空";
}

export interface KolCompareResult {
  date: string;
  found: boolean;
  summary: string;
  consensus: string[];
  divergence: string[];
  kolViews: KolView[];
  channelCount: number;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 2 * 60 * 60;
const MAX_CHANNELS = 50; // 支持最多50个频道对比（避免LLM上下文溢出）
const PER_CHANNEL_MSGS = 30;
const MAX_MATERIAL_PER_CHANNEL = 1500;

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/**
 * 获取上一个交易日 18:00 的 UTC 时刻（股市收盘后到现在）
 * - 工作日 18:00 之前 → 前一天 18:00
 * - 工作日 18:00 之后 → 当天 18:00
 * - 周六 → 周五 18:00
 * - 周日 → 周五 18:00
 */
function getLastTradingDayCloseUtc(now: Date = new Date()): Date {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  const bjHour = bj.getUTCHours();
  const bjDay = bj.getUTCDay(); // 0=周日, 6=周六

  let targetDate = new Date(bj);

  // 如果当前是周六，回退到周五 18:00
  if (bjDay === 6) {
    targetDate.setUTCDate(bj.getUTCDate() - 1);
  }
  // 如果当前是周日，回退到周五 18:00
  else if (bjDay === 0) {
    targetDate.setUTCDate(bj.getUTCDate() - 2);
  }
  // 工作日 18:00 之前，回退到前一天 18:00
  else if (bjHour < 18) {
    targetDate.setUTCDate(bj.getUTCDate() - 1);
    // 如果前一天是周日，再往前到周五
    if (targetDate.getUTCDay() === 0) {
      targetDate.setUTCDate(targetDate.getUTCDate() - 2);
    }
  }

  // 设置为 18:00（北京时间）
  targetDate.setUTCHours(18, 0, 0, 0);

  // 转换为 UTC（北京时间 18:00 = UTC 10:00）
  return new Date(targetDate.getTime() - 8 * 3600_000);
}

async function gatherChannelTodayMaterial(channelId: string, since: Date) {
  const msgs = await prisma.message.findMany({
    where: {
      channelId,
      createdAt: { gte: since },
      channel: { isActive: true },
    },
    orderBy: { createdAt: "desc" },
    take: PER_CHANNEL_MSGS,
    select: {
      content: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });

  if (msgs.length === 0) return { channelName: "", material: "", count: 0 };

  const channelName = msgs[0].channel.name;
  const texts = msgs
    .map((m) =>
      appendUniqueOcrText(
        m.content,
        m.imagesList.map((img) => img.ocrText).filter((t): t is string => Boolean(t))
      )
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean)
    .map((t) => `- ${t.slice(0, 300)}`);

  let material = texts.join("\n");
  if (material.length > MAX_MATERIAL_PER_CHANNEL) {
    material = material.slice(0, MAX_MATERIAL_PER_CHANNEL);
  }

  return { channelName, material, count: msgs.length };
}

function empty(date: string): KolCompareResult {
  return {
    date,
    found: false,
    summary: "今天你订阅的频道讨论较少，暂时无法生成观点对比。",
    consensus: [],
    divergence: [],
    kolViews: [],
    channelCount: 0,
    asOf: new Date().toISOString(),
    disclaimer: KOL_COMPARE_DISCLAIMER,
  };
}

class KolCompareSoftFail extends Error {
  constructor(public result: KolCompareResult) {
    super("kol_compare_soft_fail");
  }
}

async function buildKolCompare(userId: string, date: string): Promise<KolCompareResult> {
  // 1. 获取用户订阅的频道（与Dashboard保持一致的过滤条件）
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      channel: {
        isActive: true,
        isListed: true, // 只统计上架的频道，与Dashboard一致
      },
    },
    select: { channelId: true },
    take: MAX_CHANNELS,
  });

  if (subs.length === 0) {
    return {
      ...empty(date),
      summary: "你还没有订阅任何频道，快去订阅专业KOL吧！",
    };
  }

  // 2. 收集今日各频道材料（从上一个交易日 18:00 开始，股市收盘后到现在）
  const since = getLastTradingDayCloseUtc();
  const channelMaterials = await Promise.all(
    subs.map((s) => gatherChannelTodayMaterial(s.channelId, since))
  );

  const validChannels = channelMaterials.filter((c) => c.count > 0 && c.material);
  if (validChannels.length === 0) {
    return {
      ...empty(date),
      channelCount: subs.length,
      summary: `今天你订阅的 ${subs.length} 个频道讨论都较少，暂时无法生成观点对比。`,
    };
  }

  // 3. 构建prompt - 使用更专业的总结能力
  const materialByChannel = validChannels
    .map((c) => `## ${c.channelName}\n${c.material}`)
    .join("\n\n");

  const prompt = `你是资深A股投资者，要把今天各路大V的观点浓缩成一份简报。

【今日日期】${date}

【各频道观点】（最新消息在前）
${materialByChannel}

【任务】
对比分析这 ${validChannels.length} 个KOL的观点，提取：
1. 总体概况（市场今天整体啥情况？大家在关注啥？）
2. 共识点（大家都在说的，最核心的2-3个）
3. 分歧点（观点明显相反的，最有价值的1-2个）
4. 各KOL核心观点（每个频道最重要的一句话）

【输出JSON】
{
  "summary": "50字内总结今天大V观点，要具体不要虚，比如'今天大家都在关注XX板块，但对明天走势分歧挺大，多空双方在XX点位僵持'",
  "consensus": [
    "具体的共识点，要有实质内容，比如'北向资金连续3天流入，外资在抄底'而不是'市场情绪谨慎'",
    "最多3条"
  ],
  "divergence": [
    "具体的分歧，要明确对立面，比如'XX机构看好反弹vs YY大V认为还要调整'",
    "最多2条，没有明显分歧就留空"
  ],
  "kolViews": [
    {
      "channelName": "频道名（原样复制）",
      "coreView": "这个频道今天最核心的观点，25字内，必须有实质内容",
      "attitude": "乐观|谨慎|中性|看空"
    }
  ]
}

【关键要求】
- summary要有料：说出具体板块、具体分歧点，别泛泛而谈
- consensus要硬核：必须是多个频道都提到的硬信息（如具体数据、具体事件）
- divergence要对立：真的是相反观点，不是"有人看多有人看空"这种废话
- kolViews要精华：每个频道最有价值的一句话，不是泛泛总结
- attitude要准确：根据实际观点判断，不瞎猜
- 禁止套话："首先其次"、"值得关注"、"需要注意"统统不要

只输出JSON，不要任何解释！`;

  // 4. 调用LLM - 提高temperature和maxTokens，增强总结能力
  const llm = await callLLM({
    messages: [{ role: "user", content: prompt }],
    purpose: "kol_compare",
    maxTokens: 2500,
    temperature: 0.7, // 提高温度，增加表达多样性
  });

  if (!llm.ok) {
    return {
      ...empty(date),
      channelCount: subs.length,
      summary: "观点对比生成暂时失败，请稍后再试。",
    };
  }

  // 5. 解析结果
  const raw = llm.content;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) {
    return {
      ...empty(date),
      channelCount: subs.length,
    };
  }

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return {
      ...empty(date),
      channelCount: subs.length,
    };
  }

  const consensus = Array.isArray(obj.consensus)
    ? obj.consensus.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 3)
    : [];

  const divergence = Array.isArray(obj.divergence)
    ? obj.divergence.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 2)
    : [];

  const kolViewsRaw = Array.isArray(obj.kolViews) ? obj.kolViews : [];
  const kolViews: KolView[] = kolViewsRaw
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      const attitude = String(o.attitude ?? "中性").trim();
      const validAttitude = ["乐观", "谨慎", "中性", "看空"].includes(attitude)
        ? (attitude as KolView["attitude"])
        : "中性";
      return {
        channelName: String(o.channelName ?? "").trim(),
        coreView: String(o.coreView ?? "").trim(),
        attitude: validAttitude,
      };
    })
    .filter((v) => v.channelName && v.coreView)
    .slice(0, 8);

  // 6. 去AI化
  const deAISummary = await quickDeAI(
    String(obj.summary ?? "").trim() || "今日各大V观点见下。",
    true
  );

  const deAIConsensus = await Promise.all(consensus.map((c) => quickDeAI(c, true)));
  const deAIDivergence = await Promise.all(divergence.map((d) => quickDeAI(d, true)));
  const deAIKolViews = await Promise.all(
    kolViews.map(async (kv) => ({
      ...kv,
      coreView: await quickDeAI(kv.coreView, true),
    }))
  );

  return {
    date,
    found: true,
    summary: deAISummary,
    consensus: deAIConsensus,
    divergence: deAIDivergence,
    kolViews: deAIKolViews,
    channelCount: subs.length,
    asOf: new Date().toISOString(),
    disclaimer: KOL_COMPARE_DISCLAIMER,
  };
}

export async function getKolCompare(userId: string): Promise<KolCompareResult> {
  const now = new Date();
  const date = beijingDate(now);
  const hourBucket = now.toISOString().slice(0, 13);

  try {
    return await cachedJson(
      `ai:kol-compare:v2:${userId}:${date}:${hourBucket}`, // v1→v2 清除旧缓存
      CACHE_TTL_SECONDS,
      async () => {
        const r = await buildKolCompare(userId, date);
        if (!r.found) throw new KolCompareSoftFail(r);
        return r;
      }
    );
  } catch (err) {
    if (err instanceof KolCompareSoftFail) return err.result;
    throw err;
  }
}
