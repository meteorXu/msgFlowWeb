import { prisma } from "@/lib/db";
import { callLLM } from "@/lib/llm";
import { listResearchChannels } from "@/lib/research-channels";
import { logInfo, logWarn } from "@/lib/server-log";

export interface CachedResearchDigest {
  content: string;
  generatedAt: string;
  model: string;
  window: {
    startIso: string;
    endIso: string;
    startLabel: string;
    endLabel: string;
  };
  sourceCount: number;
  messageCount: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
}

interface ResearchMessageInput {
  channelName: string;
  createdAt: string;
  content: string;
}

const DIGEST_LOOKBACK_HOURS = 36;
const MAX_MESSAGES = 180;
const MAX_CONTENT_CHARS = 900;

function toChinaDate(d: Date): Date {
  const utc = d.getTime() + d.getTimezoneOffset() * 60_000;
  return new Date(utc + 8 * 3_600_000);
}

function formatChina(d: Date): string {
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function researchDigestKeyForDate(d: Date = new Date()): string {
  const bj = toChinaDate(d);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bj.getUTCDate()).padStart(2, "0");
  return `research_digest_${y}${m}${dd}`;
}

function computeDigestWindow(now: Date = new Date()) {
  const start = new Date(now.getTime() - DIGEST_LOOKBACK_HOURS * 3_600_000);
  return {
    start,
    end: now,
    startLabel: formatChina(start),
    endLabel: formatChina(now),
  };
}

export async function readResearchDigestFromCache(
  key: string,
): Promise<CachedResearchDigest | null> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key } });
    if (!row) return null;
    const obj = JSON.parse(row.value);
    if (typeof obj?.content !== "string" || obj.content.trim().length === 0) return null;
    return obj as CachedResearchDigest;
  } catch {
    return null;
  }
}

async function writeResearchDigestToCache(
  key: string,
  digest: CachedResearchDigest,
): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(digest) },
    create: {
      key,
      value: JSON.stringify(digest),
      description: `智库聚合 ${digest.window.endLabel} 生成`,
    },
  });
}

function buildResearchDigestMessages(input: {
  window: ReturnType<typeof computeDigestWindow>;
  messages: ResearchMessageInput[];
}) {
  return [
    {
      role: "system" as const,
      content:
        "你是顶级买方研究主管,负责把多个智库/研报信息源压缩成可交易、可复盘的中文研究简报。只基于给定材料,不要编造价格、涨跌幅、评级或未出现的结论。",
    },
    {
      role: "user" as const,
      content: JSON.stringify({
        task:
          "输出一份智库聚合简报。结构固定: 1) 今日主线(3-5条,每条含逻辑链); 2) 重点机会与催化; 3) 分歧/风险; 4) 分频道摘要; 5) 明日跟踪清单。要求短句、信息密度高、避免空话。",
        window: {
          start: input.window.startLabel,
          end: input.window.endLabel,
        },
        messages: input.messages,
      }),
    },
  ];
}

export interface GenerateResearchDigestResult {
  ok: boolean;
  key: string;
  digest: CachedResearchDigest | null;
  regenerated: boolean;
  error?: string;
}

export async function getOrGenerateResearchDigest(
  opts: { force?: boolean } = {},
): Promise<GenerateResearchDigestResult> {
  const key = researchDigestKeyForDate();
  const existing = await readResearchDigestFromCache(key);
  if (existing && !opts.force) {
    logInfo("research_digest", "cache_hit", { key, model: existing.model });
    return { ok: true, key, digest: existing, regenerated: false };
  }

  const channels = await listResearchChannels();
  const channelIds = channels.map((c) => c.id);
  if (channelIds.length === 0) {
    logWarn("research_digest", "no_research_channels", { key });
    return { ok: false, key, digest: existing, regenerated: false, error: "no_research_channels" };
  }

  const window = computeDigestWindow();
  const rows = await prisma.message.findMany({
    where: {
      channelId: { in: channelIds },
      createdAt: { gte: window.start, lte: window.end },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_MESSAGES,
    select: {
      content: true,
      createdAt: true,
      channel: { select: { name: true } },
      links: { select: { url: true, urlType: true, fetchStatus: true } },
    },
  });

  const messages = rows
    .filter((m) => m.content.trim().length > 0)
    .map((m) => ({
      channelName: m.channel.name,
      createdAt: formatChina(m.createdAt),
      content: [
        m.content.trim(),
        ...m.links.map((link) => `[${link.urlType}:${link.fetchStatus}] ${link.url}`),
      ].join("\n").slice(0, MAX_CONTENT_CHARS),
    }));

  logInfo("research_digest", "input_prepared", {
    key,
    channelCount: channels.length,
    rawRows: rows.length,
    messageCount: messages.length,
    messagesWithLinks: rows.filter((m) => m.links.length > 0).length,
    linkCount: rows.reduce((sum, m) => sum + m.links.length, 0),
    force: opts.force === true,
  });

  if (messages.length === 0) {
    logWarn("research_digest", "no_recent_messages", { key, channelCount: channels.length });
    return { ok: false, key, digest: existing, regenerated: false, error: "no_recent_messages" };
  }

  const llmRes = await callLLM({
    messages: buildResearchDigestMessages({ window, messages }),
    temperature: 0.25,
    maxTokens: 2400,
    timeoutMs: 90_000,
    purpose: "research_digest",
  });

  if (!llmRes.ok) {
    logWarn("research_digest", "llm_failed", {
      key,
      error: llmRes.error,
      model: llmRes.model,
      provider: llmRes.provider,
      latencyMs: llmRes.latencyMs,
    });
    return {
      ok: false,
      key,
      digest: existing,
      regenerated: false,
      error: llmRes.error,
    };
  }

  const content = llmRes.content.trim();
  if (!content) {
    logWarn("research_digest", "empty_digest_content", { key, model: llmRes.model });
    return {
      ok: false,
      key,
      digest: existing,
      regenerated: false,
      error: "empty_digest_content",
    };
  }

  const digest: CachedResearchDigest = {
    content,
    generatedAt: new Date().toISOString(),
    model: llmRes.model,
    window: {
      startIso: window.start.toISOString(),
      endIso: window.end.toISOString(),
      startLabel: window.startLabel,
      endLabel: window.endLabel,
    },
    sourceCount: channels.length,
    messageCount: messages.length,
    inputTokens: llmRes.inputTokens,
    outputTokens: llmRes.outputTokens,
    cost: llmRes.cost,
    latencyMs: llmRes.latencyMs,
  };

  await writeResearchDigestToCache(key, digest);
  logInfo("research_digest", "generated", {
    key,
    model: digest.model,
    messageCount: digest.messageCount,
    sourceCount: digest.sourceCount,
    inputTokens: digest.inputTokens,
    outputTokens: digest.outputTokens,
    latencyMs: digest.latencyMs,
  });
  return { ok: true, key, digest, regenerated: true };
}
