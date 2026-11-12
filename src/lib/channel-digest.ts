import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import { extractJsonObject } from "@/lib/json-extract";
import { getIntradaySignals } from "@/lib/intraday-signals";
import { getPlanMessages } from "@/lib/plan-messages";

/**
 * 盘前计划 / 盘中交易的 LLM 汇总。
 *
 * 规则判定出来的信号会有噪音：措辞像交易但其实是在讨论，
 * 或者反过来，话说得太短、规则没抓到但确实是交易。
 * 这个汇总干两件事：
 *   1. 把这一页的有效观点拢成几句要点
 *   2. 挑出「其实不算」的那几条，页面把它们标成噪音（不删，只是标）
 *
 * 汇总结果落在 SystemSettings，页面只读 —— 页面不因为 LLM 变慢。
 */

export type DigestKind = "plan" | "intraday";

export interface ChannelDigest {
  kind: DigestKind;
  updatedAt: string;
  /** 一句话概括 */
  headline: string;
  /** 分条要点 */
  points: string[];
  /** 判定为「其实不算」的消息 id —— 页面把它们标成噪音 */
  noiseIds: string[];
  /** 判定为「确实是」的消息 id —— 模型只审了其中一部分，其余两个集合之外的算「未复核」 */
  confirmedIds: string[];
  /** 参与汇总的原始条数 */
  sourceCount: number;
  model: string | null;
}

const SETTING_KEYS: Record<DigestKind, string> = {
  plan: "channel_digest_plan",
  intraday: "channel_digest_intraday",
};

/** 喂给模型的单条内容长度上限。 */
const ITEM_CLIP = 220;
/** 一次最多喂多少条。 */
const MAX_ITEMS = 80;
/** 输出预算。 */
const MAX_OUTPUT_TOKENS = 4000;

interface DigestCandidate {
  id: string;
  channel: string;
  time: string;
  content: string;
}

const PLAN_SYSTEM_PROMPT = [
  "你在整理一个 A 股内容平台的「盘前计划」汇总。",
  "输入是各频道在收盘后到次日开盘前发布的计划类消息（规则已经筛过一轮）。",
  "你的任务：",
  "1. 挑出**真正的次日计划**（说了打算买什么、卖什么、关注什么方向、什么价位、什么节奏）。",
  "2. 讨论、寒暄、复述行情、纯情绪表达 —— 这些不算计划，放进 noiseIds。",
  "3. 把有效计划拢成几句要点：同方向的合并，保留具体的票、方向、价位和操作。",
  "4. **要点按频道分组输出**：每条要点以「频道名｜要点」开头，频道名用输入里给出的频道名（不要自创、不要缩写）。",
  "   同一个频道有多条要点就写多行，频道名照抄；整体性的结论（不专属于某一个频道）才写不带「｜」的要点。",
  "严禁编造材料里没有的股票、价位或结论。",
  "只输出一个 JSON 对象：",
  '{"headline":"一句话概括今天的计划基调","points":["频道名｜要点1","频道名｜要点2"],"confirmedIds":["确实是计划的消息id"],"noiseIds":["不算计划的消息id"]}',
  "points 最多 8 条，每条不超过 40 字（频道名前缀另算，最多 12 字）。confirmedIds 和 noiseIds 只能来自输入里给出的 id，两者不要重叠。",
].join("\n");

const INTRADAY_SYSTEM_PROMPT = [
  "你在整理一个 A 股内容平台的「盘中交易」汇总。",
  "输入是各频道在交易时段内发出的、规则判定为买入/卖出的消息。",
  "你的任务：",
  "1. 挑出**真的发生了交易动作**的：明确说了买/卖/加/减/清仓，并且指向某个标的。",
  "2. 只是复述、讨论、假设、反驳、问别人 —— 这些不算交易动作，放进 noiseIds。",
  "3. 把有效动作拢成几句要点：合并同一标的的重复动作，写清楚买还是卖、什么票。",
  "严禁编造材料里没有的股票或方向。",
  "只输出一个 JSON 对象：",
  '{"headline":"一句话概括盘中的动作","points":["要点1","要点2"],"confirmedIds":["确实是交易动作的消息id"],"noiseIds":["不算交易动作的消息id"]}',
  "points 最多 10 条，每条不超过 40 字。confirmedIds 和 noiseIds 只能来自输入里给出的 id，两者不要重叠。",
].join("\n");

function buildItems(items: DigestCandidate[]): string {
  return items
    .map(
      (item) =>
        `[${item.id}] ${item.time} ${item.channel}｜${item.content.slice(0, ITEM_CLIP)}`,
    )
    .join("\n");
}

function parseDigest(
  kind: DigestKind,
  raw: string,
  candidates: DigestCandidate[],
): ChannelDigest | null {
  const obj = extractJsonObject(raw);
  if (!obj) return null;

  const headline = typeof obj.headline === "string" ? obj.headline.trim() : "";
  const points = Array.isArray(obj.points)
    ? obj.points
        .filter((p): p is string => typeof p === "string")
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 10)
    : [];

  // 模型可能编 id —— 只认输入里真实存在的
  const realIds = new Set(candidates.map((c) => c.id));
  const noiseIds = Array.isArray(obj.noiseIds)
    ? obj.noiseIds
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => realIds.has(id))
    : [];
  const confirmedIds = Array.isArray(obj.confirmedIds)
    ? obj.confirmedIds
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => realIds.has(id) && !noiseIds.includes(id))
    : [];

  if (!headline && points.length === 0) return null;

  return {
    kind,
    updatedAt: new Date().toISOString(),
    headline,
    points,
    noiseIds,
    confirmedIds,
    sourceCount: candidates.length,
    model: null,
  };
}

async function refreshDigest(
  kind: DigestKind,
  candidates: DigestCandidate[],
): Promise<ChannelDigest | null> {
  if (candidates.length === 0) return null;

  const llm = await callLLM({
    messages: [
      {
        role: "system",
        content: kind === "plan" ? PLAN_SYSTEM_PROMPT : INTRADAY_SYSTEM_PROMPT,
      },
      {
        role: "user",
        content:
          `以下是 ${candidates.length} 条消息，每行开头方括号里是消息 id：\n\n${buildItems(candidates)}`,
      },
    ],
    purpose: `channel_digest_${kind}`,
    maxTokens: MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    timeoutMs: 120_000,
  });

  if (!llm.ok) return null;
  const digest = parseDigest(kind, llm.content, candidates);
  if (!digest) return null;
  digest.model = llm.model;

  const key = SETTING_KEYS[kind];
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(digest), description: `${kind} 汇总` },
    create: { key, value: JSON.stringify(digest), description: `${kind} 汇总` },
  });
  return digest;
}

/** 盘前计划汇总：每小时一次。 */
export async function refreshPlanDigest(now = new Date()): Promise<ChannelDigest | null> {
  const result = await getPlanMessages(null);
  const candidates: DigestCandidate[] = result.groups.flatMap((group) =>
    group.messages.map((message) => ({
      id: message.id,
      channel: message.channelName,
      time: new Date(message.createdAt).toISOString().slice(11, 16),
      content: message.content,
    })),
  );
  return refreshDigest("plan", candidates.slice(0, MAX_ITEMS));
}

/** 盘中交易汇总：每 5 分钟一次，只在有信号时才跑。 */
export async function refreshIntradayDigest(now = new Date()): Promise<ChannelDigest | null> {
  const result = await getIntradaySignals(null);
  if (result.totalSignals === 0) return null;

  const candidates: DigestCandidate[] = result.channels.flatMap((channel) =>
    [...channel.buys, ...channel.sells].map((signal) => ({
      id: signal.id,
      channel: channel.name,
      time: signal.timeLabel,
      content: signal.content,
    })),
  );
  return refreshDigest("intraday", candidates.slice(0, MAX_ITEMS));
}

export async function readDigest(kind: DigestKind): Promise<ChannelDigest | null> {
  const row = await prisma.systemSettings.findUnique({
    where: { key: SETTING_KEYS[kind] },
    select: { value: true },
  });
  if (!row) return null;
  try {
    return JSON.parse(row.value) as ChannelDigest;
  } catch {
    return null;
  }
}
