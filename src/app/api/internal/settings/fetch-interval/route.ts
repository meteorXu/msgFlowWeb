import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";
import {
  LEGACY_INTERVAL_KEY,
  POLL_TIER_INTERVAL_KEYS,
  POLL_TIERS,
  resolvePollTierIntervals,
} from "@/lib/poll-tier";

export const dynamic = "force-dynamic";

/**
 * GET /api/internal/settings/fetch-interval
 *
 * 返回采集侧的调度参数。
 *
 * 早期只有一个 fetch_interval_seconds（全频道共用一个定时器）。现在按拉取档位
 * 分开返回 —— 高频档走独立定时器，慢速档（研报/中长线）可以放慢而不拖累快讯。
 *
 * 响应体同时保留旧的 fetch_interval_seconds（= normal 档的值），
 * 让还在用旧字段的 worker 不至于读不到东西。
 */
export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const keys = [
      LEGACY_INTERVAL_KEY,
      ...POLL_TIERS.map((tier) => POLL_TIER_INTERVAL_KEYS[tier]),
      ...POLL_TIERS.map((tier) => `runtime_stats_${tier}`),
    ];
    const rows = await prisma.systemSettings.findMany({
      where: { key: { in: keys } },
      select: { key: true, value: true },
    });

    const raw = Object.fromEntries(rows.map((row) => [row.key, row.value]));

    // resolvePollTierIntervals 内部已经处理了「档位没配 -> 回落到旧的全局间隔」。
    const byTier = resolvePollTierIntervals(raw);

    // 每档实测一轮耗时 —— 间隔的下限其实是这个数，不是配置里的数。
    const runtimeStats: Record<string, unknown> = {};
    for (const tier of POLL_TIERS) {
      const rawStats = raw[`runtime_stats_${tier}`];
      if (!rawStats) continue;
      try {
        runtimeStats[tier] = JSON.parse(rawStats);
      } catch {
        // 存坏了就当没有，别让整个设置接口挂掉
      }
    }

    const etag = `"fetch-interval-${POLL_TIERS.map((tier) => byTier[tier]).join("-")}"`;
    const headers = {
      ETag: etag,
      "Cache-Control": "private, no-cache",
    };
    const clientEtags = (req.headers.get("if-none-match") || "")
      .split(",")
      .map((value) => value.trim());

    if (clientEtags.includes(etag) || clientEtags.includes("*")) {
      return new Response(null, { status: 304, headers });
    }

    return NextResponse.json(
      {
        // 旧字段保留：等于 normal 档
        fetch_interval_seconds: byTier.normal,
        fetch_intervals: byTier,
        runtime_stats: runtimeStats,
        ...Object.fromEntries(
          POLL_TIERS.map((tier) => [POLL_TIER_INTERVAL_KEYS[tier], byTier[tier]]),
        ),
      },
      { headers },
    );
  } catch (error) {
    console.error("Failed to fetch scheduler interval:", error);
    return NextResponse.json({ error: "Failed to fetch setting" }, { status: 500 });
  }
}
