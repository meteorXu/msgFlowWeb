import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import type { LLMResult } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { buildDigestMessages } from "@/lib/personal-digest-prompt";
import { beijingMidnightUtc } from "@/lib/today-material";

/**
 * AI 个性化早晚报编排层。用户**订阅**频道当天(北京 00:00→现在)内容 → LLM 贴身简报。
 * 合规:只聚合呈现观点,固定附免责。
 * 防超时:材料按上限截断 + 整体硬时限(provider 慢/重试时也能快速降级,不挂起请求)。
 */
export const DIGEST_DISCLAIMER =
  "本简报仅聚合呈现你订阅频道的公开观点,不构成任何投资建议。市场有风险,决策需独立判断。";

export interface PersonalDigest {
  date: string;
  found: boolean;
  overall: string;
  channels: { name: string; summary: string }[];
  subscribedCount: number;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 60 * 60;
const MAX_MESSAGES = 300;
const PER_CHANNEL_MSGS = 12;
const MAX_MATERIAL_CHARS = 12_000; // 喂 LLM 材料上限:订阅多/内容多时截断,避免 prompt 过大拖慢导致超时
const LLM_TIMEOUT_MS = 30_000; // 单次 provider 调用超时
const DIGEST_DEADLINE_MS = 55_000; // 整体硬时限:无论 provider 重试/兜底,最长 55s 后降级返回

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function gatherUserMaterial(userId: string): Promise<{ material: string; subCount: number; msgCount: number }> {
  const now = new Date();
  // 范围:用户全部有效订阅(未过期)的频道。
  const subs = await prisma.subscription.findMany({
    where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { channelId: true },
  });
  const channelIds = subs.map((s) => s.channelId);
  if (channelIds.length === 0) return { material: "", subCount: 0, msgCount: 0 };

  // 时间窗:当天北京 00:00 → 现在;总条数 ≤ 300。
  const rows = await prisma.message.findMany({
    where: { channelId: { in: channelIds }, createdAt: { gte: beijingMidnightUtc() }, channel: { isActive: true } },
    orderBy: { createdAt: "desc" },
    take: MAX_MESSAGES,
    select: {
      content: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });
  // 按频道分组
  const byChannel = new Map<string, string[]>();
  for (const r of rows) {
    const text = appendUniqueOcrText(r.content, r.imagesList.map((i) => i.ocrText).filter((t): t is string => Boolean(t)))
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    const arr = byChannel.get(r.channel.name) ?? [];
    if (arr.length < PER_CHANNEL_MSGS) arr.push(text.slice(0, 200));
    byChannel.set(r.channel.name, arr);
  }
  let material = Array.from(byChannel.entries())
    .map(([name, texts]) => `### ${name}\n${texts.map((t) => `- ${t}`).join("\n")}`)
    .join("\n\n");
  if (material.length > MAX_MATERIAL_CHARS) material = material.slice(0, MAX_MATERIAL_CHARS);
  return { material, subCount: channelIds.length, msgCount: rows.length };
}

function empty(date: string, subCount: number, overall?: string): PersonalDigest {
  return {
    date,
    found: false,
    overall: overall ?? (subCount === 0 ? "你还没有订阅任何频道,去「策略信源」订阅几个,就能收到贴身简报了。" : "你订阅的频道今天内容较少,暂无简报。"),
    channels: [],
    subscribedCount: subCount,
    asOf: new Date().toISOString(),
    disclaimer: DIGEST_DISCLAIMER,
  };
}

class DigestSoftFail extends Error {
  constructor(public result: PersonalDigest) {
    super("digest_soft_fail");
  }
}

async function build(userId: string, date: string): Promise<PersonalDigest> {
  const { material, subCount, msgCount } = await gatherUserMaterial(userId);
  if (subCount === 0 || msgCount === 0) return empty(date, subCount);

  // 整体硬时限:即便 provider 超时重试 + 兜底切换,也最多等 DIGEST_DEADLINE_MS 后降级,绝不长挂。
  const deadline = new Promise<LLMResult>((resolve) =>
    setTimeout(
      () => resolve({ ok: false, error: "digest_deadline", model: "", provider: "minimax", latencyMs: DIGEST_DEADLINE_MS }),
      DIGEST_DEADLINE_MS,
    ),
  );
  const llm = await Promise.race([
    callLLM({
      messages: buildDigestMessages(date, material),
      purpose: "personal_digest",
      maxTokens: 1400,
      temperature: 0.4,
      timeoutMs: LLM_TIMEOUT_MS,
    }),
    deadline,
  ]);
  if (!llm.ok) return empty(date, subCount, "贴身简报暂时生成失败(内容较多或服务繁忙),请稍后再试。");

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return empty(date, subCount);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return empty(date, subCount);
  }
  const chRaw = Array.isArray(obj.channels) ? obj.channels : [];
  const channels = chRaw
    .map((x) => {
      const o = (x ?? {}) as Record<string, unknown>;
      return { name: String(o.name ?? "").trim(), summary: String(o.summary ?? "").replace(/\s+/g, " ").trim() };
    })
    .filter((c) => c.name && c.summary)
    .slice(0, 20);

  return {
    date,
    found: channels.length > 0,
    overall: String(obj.overall ?? "").replace(/\s+/g, " ").trim() || "你关注的频道今天动态见下。",
    channels,
    subscribedCount: subCount,
    asOf: new Date().toISOString(),
    disclaimer: DIGEST_DISCLAIMER,
  };
}

export async function getPersonalDigest(userId: string): Promise<PersonalDigest> {
  const now = new Date();
  const date = beijingDate(now);
  const hourBucket = now.toISOString().slice(0, 13);
  try {
    return await cachedJson(`ai:personal-digest:v1:${userId}:${hourBucket}`, CACHE_TTL_SECONDS, async () => {
      const r = await build(userId, date);
      if (!r.found) throw new DigestSoftFail(r);
      return r;
    });
  } catch (err) {
    if (err instanceof DigestSoftFail) return err.result;
    throw err;
  }
}
