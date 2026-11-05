import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { notifyTradingChannelSync } from "@/lib/trading-channel-sync";
import { prisma } from "@/lib/db";
import { normalizePollTier } from "@/lib/poll-tier";

/**
 * POST /api/admin/channels/poll-tier
 *
 * 批量设置频道的拉取档位。
 *
 * 为什么需要它:频道已经近百个,逐个打开表单改下拉框不现实。
 * 档位决定 worker 多久拉一次这个频道 —— 7×24 快讯这类要即时性的走高频档,
 * 研报/中长线这类走低频档,两边各跑各的定时器。
 */
export async function POST(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const channelIds = Array.isArray(body?.channelIds)
      ? body.channelIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0)
      : [];
    if (channelIds.length === 0) {
      return NextResponse.json({ error: "channelIds 不能为空" }, { status: 400 });
    }

    const pollTier = normalizePollTier(body?.pollTier);
    const result = await prisma.channel.updateMany({
      where: { id: { in: channelIds } },
      data: { pollTier },
    });

    // 档位变了要让采集侧尽快重新分组，否则 worker 还按旧档位跑。
    await notifyTradingChannelSync(`channel-poll-tier:${pollTier}:${result.count}`);

    return NextResponse.json({ updated: result.count, pollTier });
  } catch (error) {
    console.error("Failed to update poll tier:", error);
    return NextResponse.json({ error: "Failed to update poll tier" }, { status: 500 });
  }
}
