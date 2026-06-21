import { prisma } from "@/lib/db";
import { cachedJson } from "@/lib/cache";
import { callLLM } from "@/lib/llm";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { buildDigestMessages } from "@/lib/personal-digest-prompt";
import { beijingMidnightUtc } from "@/lib/today-material";

/**
 * AI 个性化早晚报编排层。用户**星标**频道当天(北京 00:00→现在)内容 → LLM 贴身简报。
 * 合规:只聚合呈现观点,固定附免责。
 */
export const DIGEST_DISCLAIMER =
  "本简报仅聚合呈现你星标频道的公开观点,不构成任何投资建议。市场有风险,决策需独立判断。";

export interface PersonalDigest {
  date: string;
  found: boolean;
  overall: string;
  channels: { name: string; summary: string }[];
  starredCount: number;
  asOf: string;
  disclaimer: string;
}

const CACHE_TTL_SECONDS = 60 * 60;
const MAX_MESSAGES = 300;

function beijingDate(d: Date): string {
  return new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

async function gatherUserMaterial(userId: string): Promise<{ material: string; starCount: number; msgCount: number }> {
  // 范围:用户星标(ChannelStar)的频道。
  const stars = await prisma.channelStar.findMany({ where: { userId }, select: { channelId: true } });
  const channelIds = stars.map((s) => s.channelId);
  if (channelIds.length === 0) return { material: "", starCount: 0, msgCount: 0 };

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
    if (arr.length < 16) arr.push(text.slice(0, 200));
    byChannel.set(r.channel.name, arr);
  }
  const material = Array.from(byChannel.entries())
    .map(([name, texts]) => `### ${name}\n${texts.map((t) => `- ${t}`).join("\n")}`)
    .join("\n\n");
  return { material, starCount: channelIds.length, msgCount: rows.length };
}

function empty(date: string, starCount: number, overall?: string): PersonalDigest {
  return {
    date,
    found: false,
    overall: overall ?? (starCount === 0 ? "你还没有星标任何频道,去「消息流」给关注的频道点个星标,就能收到贴身简报了。" : "你星标的频道今天内容较少,暂无简报。"),
    channels: [],
    starredCount: starCount,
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
  const { material, starCount, msgCount } = await gatherUserMaterial(userId);
  if (starCount === 0 || msgCount === 0) return empty(date, starCount);

  const llm = await callLLM({
    messages: buildDigestMessages(date, material),
    purpose: "personal_digest",
    maxTokens: 1600,
    temperature: 0.4,
  });
  if (!llm.ok) return empty(date, starCount, "贴身简报暂时生成失败,请稍后再试。");

  const raw = llm.content;
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s < 0 || e <= s) return empty(date, starCount);
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(raw.slice(s, e + 1));
  } catch {
    return empty(date, starCount);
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
    starredCount: starCount,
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
