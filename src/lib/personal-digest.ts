import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { buildDigestMessages } from "@/lib/personal-digest-prompt";

/**
 * AI 个性化早晚报编排层。用户订阅频道今日内容 → LLM 贴身简报 → 容错解析 → 按用户+小时缓存。
 * 合规:只聚合呈现观点,固定附免责。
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

const LOOKBACK_HOURS = 14;
const CACHE_TTL_SECONDS = 60 * 60;

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function gatherUserMaterial(userId: string): Promise<{ material: string; subCount: number; msgCount: number }> {
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: { userId, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { channelId: true },
  });
  const channelIds = subs.map((s) => s.channelId);
  if (channelIds.length === 0) return { material: "", subCount: 0, msgCount: 0 };

  const start = new Date(Date.now() - LOOKBACK_HOURS * 3600_000);
  const rows = await prisma.message.findMany({
    where: { channelId: { in: channelIds }, createdAt: { gte: start }, channel: { isActive: true } },
    orderBy: { createdAt: "desc" },
    take: 300,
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
    if (arr.length < 12) arr.push(text.slice(0, 200));
    byChannel.set(r.channel.name, arr);
  }
  const material = Array.from(byChannel.entries())
    .map(([name, texts]) => `### ${name}\n${texts.map((t) => `- ${t}`).join("\n")}`)
    .join("\n\n");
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

  const llm = await callLLM({
    messages: buildDigestMessages(date, material),
    purpose: "personal_digest",
    maxTokens: 1600,
    temperature: 0.4,
  });
  if (!llm.ok) return empty(date, subCount, "贴身简报暂时生成失败,请稍后再试。");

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
