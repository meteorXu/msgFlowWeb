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

/** 北京时间今天 00:00 对应的 UTC 时刻（用于获取全天数据，不只是盘中） */
function beijingMidnightUtc(now: Date = new Date()): Date {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()) - 8 * 3600_000);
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
  // 1. 获取用户订阅的频道
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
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

  // 2. 收集今日各频道材料（从北京时间00:00开始，获取全天数据）
  const since = beijingMidnightUtc();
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

  // 3. 构建prompt
  const materialByChannel = validChannels
    .map((c) => `## ${c.channelName}\n${c.material}`)
    .join("\n\n");

  const prompt = `你是专业的A股分析师。现在有 ${validChannels.length} 个专业KOL/机构频道的今日观点，请对比分析并提取核心信息。

今日日期：${date}

各频道观点（按消息倒序）：
${materialByChannel}

请严格按JSON格式输出：
{
  "summary": "今天这些大V观点的总体概况（60字内，口语化）",
  "consensus": ["共识点1", "共识点2", "共识点3"],
  "divergence": ["分歧点1", "分歧点2"],
  "kolViews": [
    {
      "channelName": "频道名",
      "coreView": "核心观点（30字内，口语化）",
      "attitude": "乐观|谨慎|中性|看空"
    }
  ]
}

要求：
1. summary要通俗易懂，避免套话
2. consensus抓最核心的共同点，3条以内
3. divergence突出最显著的观点差异，2条以内
4. kolViews至少包含3个有价值观点的频道
5. attitude要准确反映态度
6. 所有文本口语化、去AI味`;

  // 4. 调用LLM
  const llm = await callLLM({
    messages: [{ role: "user", content: prompt }],
    purpose: "kol_compare",
    maxTokens: 1800,
    temperature: 0.4,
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
      `ai:kol-compare:v1:${userId}:${date}:${hourBucket}`,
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
