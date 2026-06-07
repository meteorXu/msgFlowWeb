/**
 * brief.ts - 盘前早知道生成器。
 *
 * 串联 brief-data + brief-prompt + llm:
 *   1. gatherBriefData(): 拉数据
 *   2. buildBriefMessages(): 装 prompt
 *   3. callLLM(): 出 markdown
 *   4. 缓存到 SystemSettings.brief_yyyymmdd
 *
 * 缓存命中逻辑(供 /api/cron/brief 和 /api/dashboard/brief 共用):
 *   - 今日 brief 已存在 → 直接返回
 *   - 否则调 LLM 重新生成
 */

import { prisma } from "@/lib/db";
import { gatherBriefData } from "./brief-data";
import { buildBriefMessages } from "./brief-prompt";
import { callLLM } from "./llm";

export interface CachedBrief {
  content: string;
  generatedAt: string;
  model: string;
  window: { startIso: string; endIso: string; startLabel: string; endLabel: string };
  inputTokens: number;
  outputTokens: number;
  cost: number;
  latencyMs: number;
}

export function briefKeyForDate(d: Date = new Date()): string {
  // 业务日期 = Asia/Shanghai 的 yyyymmdd
  const utc = d.getTime() + d.getTimezoneOffset() * 60_000;
  const bj = new Date(utc + 8 * 3_600_000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(bj.getUTCDate()).padStart(2, "0");
  return `brief_${y}${m}${dd}`;
}

export async function readBriefFromCache(key: string): Promise<CachedBrief | null> {
  try {
    const row = await prisma.systemSettings.findUnique({ where: { key } });
    if (!row) return null;
    const obj = JSON.parse(row.value);
    if (typeof obj?.content !== "string") return null;
    return obj as CachedBrief;
  } catch {
    return null;
  }
}

export async function writeBriefToCache(key: string, brief: CachedBrief): Promise<void> {
  await prisma.systemSettings.upsert({
    where: { key },
    update: { value: JSON.stringify(brief) },
    create: {
      key,
      value: JSON.stringify(brief),
      description: `盘前早知道 ${brief.window.endLabel} 生成`,
    },
  });
}

export interface GenerateBriefResult {
  ok: boolean;
  brief: CachedBrief | null;
  error?: string;
  regenerated: boolean;
}

export async function generateTodayBrief(
  opts: { now?: Date; endAt?: Date } = {},
): Promise<GenerateBriefResult> {
  const now = opts.now ?? new Date();
  const data = await gatherBriefData(now, { endAt: opts.endAt });
  const messages = buildBriefMessages(data);

  const llmRes = await callLLM({
    messages,
    temperature: 0.3,
    maxTokens: 2048,
  });

  if (!llmRes.ok) {
    return {
      ok: false,
      brief: null,
      error: llmRes.error,
      regenerated: false,
    };
  }

  if (!llmRes.content.trim()) {
    return {
      ok: false,
      brief: null,
      error: "LLM 返回内容为空",
      regenerated: false,
    };
  }

  return {
    ok: true,
    brief: {
      content: llmRes.content,
      generatedAt: new Date().toISOString(),
      model: llmRes.model,
      window: data.window,
      inputTokens: llmRes.inputTokens,
      outputTokens: llmRes.outputTokens,
      cost: llmRes.cost,
      latencyMs: llmRes.latencyMs,
    },
    regenerated: true,
  };
}

/**
 * 读取今日 brief,不存在或过期则生成。
 * - force=true 时强制重生成(调试用)
 */
export async function getOrGenerateTodayBrief(
  opts: { force?: boolean } = {},
): Promise<GenerateBriefResult> {
  const key = briefKeyForDate();
  const existing = await readBriefFromCache(key);
  if (existing && !opts.force) {
    return { ok: true, brief: existing, regenerated: false };
  }

  const generated = await generateTodayBrief();
  if (!generated.ok || !generated.brief) {
    return {
      ok: false,
      brief: existing, // 失败时返回旧版本(如果有)
      error: generated.error,
      regenerated: false,
    };
  }

  await writeBriefToCache(key, generated.brief);
  return { ok: true, brief: generated.brief, regenerated: true };
}
