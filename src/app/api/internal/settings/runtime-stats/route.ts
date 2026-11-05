import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { POLL_TIERS, type PollTier } from "@/lib/poll-tier";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/settings/runtime-stats
 *
 * 采集侧回传每个档位「实测一轮耗时」。
 *
 * 为什么需要：拉取间隔是阻塞式批处理 —— 一轮要 34 秒时，把间隔设成 3 秒
 * 实际仍然是 34 秒一轮。把实测值摆到页面上，管理员才知道这一档现在的
 * 延迟下限在哪，而不是照着一个够不着的数字去调。
 */
export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const body = await req.json();
    const lane = String(body?.lane ?? "").trim().toLowerCase();
    if (!(POLL_TIERS as readonly string[]).includes(lane)) {
      return NextResponse.json({ error: "unknown lane" }, { status: 400 });
    }

    const wallMs = Number(body?.wallMs);
    if (!Number.isFinite(wallMs) || wallMs < 0) {
      return NextResponse.json({ error: "wallMs must be a non-negative number" }, { status: 400 });
    }

    const payload = JSON.stringify({
      lane,
      wallMs: Math.round(wallMs),
      tasks: Number.isFinite(Number(body?.tasks)) ? Math.round(Number(body.tasks)) : null,
      at: new Date().toISOString(),
    });

    await prisma.systemSettings.upsert({
      where: { key: `runtime_stats_${lane as PollTier}` },
      create: { key: `runtime_stats_${lane as PollTier}`, value: payload },
      update: { value: payload },
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Failed to store runtime stats:", error);
    return NextResponse.json({ error: "Failed to store runtime stats" }, { status: 500 });
  }
}
