import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { notifyTradingChannelSync } from "@/lib/trading-channel-sync";
import { prisma } from "@/lib/db";
import {
  AUTO_TIER_WINDOW_DAYS,
  normalizePollTier,
  suggestPollTier,
  type PollTier,
} from "@/lib/poll-tier";

/**
 * POST /api/admin/channels/auto-tier
 *
 * 按规则给频道分档 —— 分类优先、消息量兜底。
 *
 * 为什么要自动：拉取频率要跟「这个频道多久出一条」匹配。人工判断 99 个频道
 * 既费劲又不稳定，而规则可以重复执行 —— 新加的频道也能随时重跑一次。
 *
 * 请求体：
 *   { dryRun?: boolean }   dryRun=true 时只算不写（默认 true，便于先看再确认）
 */
export async function POST(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const dryRun = body?.dryRun !== false;

    const since = new Date(Date.now() - AUTO_TIER_WINDOW_DAYS * 24 * 3600 * 1000);

    const [channels, counts] = await Promise.all([
      prisma.channel.findMany({
        where: { isActive: true },
        select: { id: true, name: true, category: true, pollTier: true },
        orderBy: { weight: "desc" },
      }),
      prisma.message.groupBy({
        by: ["channelId"],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
    ]);

    const countByChannel = new Map(
      counts.map((row) => [row.channelId, row._count._all]),
    );

    const proposals = channels.map((channel) => {
      const total = countByChannel.get(channel.id) ?? 0;
      const messagesPerDay = total / AUTO_TIER_WINDOW_DAYS;
      const suggested = suggestPollTier({
        category: channel.category,
        messagesPerDay,
      });
      return {
        channelId: channel.id,
        name: channel.name,
        category: channel.category ?? null,
        currentTier: normalizePollTier(channel.pollTier),
        suggestedTier: suggested,
        messagesPerDay: Math.round(messagesPerDay * 10) / 10,
        changed: suggested !== normalizePollTier(channel.pollTier),
      };
    });

    const changed = proposals.filter((p) => p.changed);
    const summary: Record<PollTier, number> = { fast: 0, normal: 0, slow: 0 };
    for (const proposal of proposals) summary[proposal.suggestedTier] += 1;

    if (dryRun) {
      return NextResponse.json({ dryRun: true, summary, changed, proposals });
    }

    if (changed.length > 0) {
      await prisma.$transaction(
        changed.map((proposal) =>
          prisma.channel.update({
            where: { id: proposal.channelId },
            data: { pollTier: proposal.suggestedTier },
          }),
        ),
      );
      // 档位变了要让采集侧尽快重新分组，否则 worker 还按旧档位跑。
      await notifyTradingChannelSync(`channel-auto-tier:${changed.length}`);
    }

    return NextResponse.json({
      dryRun: false,
      applied: changed.length,
      summary,
      changed,
    });
  } catch (error) {
    console.error("Failed to auto-assign poll tiers:", error);
    return NextResponse.json({ error: "Failed to auto-assign poll tiers" }, { status: 500 });
  }
}
