import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";
import {
  normalizeRuntimeStatSnapshot,
  runtimeStatsSettingKey,
  shouldPersistRuntimeStat,
  writeRuntimeStatSnapshot,
} from "@/lib/runtime-stats";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/settings/runtime-stats
 *
 * 采集侧回报每个档位「实测一轮耗时」。
 *
 * 为什么需要：拉取间隔是阻塞式批处理 —— 一轮要 34 秒时，把间隔设成 3 秒，
 * 实际仍然是 34 秒一轮。把实测值摆到页面上，管理员才知道这一档现在的
 * 延迟下限在哪，而不是照着一个够不着的数字去调。
 *
 * 为什么不再每次写库：fast 档 15 秒一轮，原来的 upsert 把单行热更新变成
 * 持续的 WAL/autovacuum 噪音。现在 Redis 保存每次最新值，SystemSettings
 * 每档最多每分钟落一次，作为冷启动兜底。
 */
export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const body = await req.json();
    const snapshot = normalizeRuntimeStatSnapshot(body);
    if (!snapshot) {
      return NextResponse.json(
        { error: "lane and non-negative wallMs are required" },
        { status: 400 },
      );
    }

    await writeRuntimeStatSnapshot(snapshot);

    const key = runtimeStatsSettingKey(snapshot.lane);
    const existing = await prisma.systemSettings.findUnique({
      where: { key },
      select: { value: true },
    });
    let previousPersistedAt: string | null = null;
    if (existing?.value) {
      try {
        const parsed = JSON.parse(existing.value) as { at?: unknown };
        previousPersistedAt = typeof parsed.at === "string" ? parsed.at : null;
      } catch {
        previousPersistedAt = null;
      }
    }

    if (shouldPersistRuntimeStat(previousPersistedAt, Date.now())) {
      await prisma.systemSettings.upsert({
        where: { key },
        create: { key, value: JSON.stringify(snapshot) },
        update: { value: JSON.stringify(snapshot) },
      });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to store runtime stats:", error);
    return NextResponse.json({ error: "Failed to store runtime stats" }, { status: 500 });
  }
}