import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveAdminRequestActor } from "@/lib/admin-request-auth";
import { listPaperSignalCandidates } from "@/lib/paper-signal-candidates";
import {
  readChannelDigestFailures,
  readIntradayDigestGaps,
} from "@/lib/channel-digest-gaps";

export const dynamic = "force-dynamic";

/**
 * 待确认队列列表（#130）。
 *
 * 默认只看被丢弃的候选（未评审 / 无汇总 / 被拒）；onlyDropped=false 时返回全部。
 */
export async function GET(req: NextRequest) {
  const actor = await resolveAdminRequestActor();
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const params = req.nextUrl.searchParams;
  const result = await listPaperSignalCandidates({
    channelId: params.get("channelId"),
    from: params.get("from"),
    to: params.get("to"),
    dropReason: params.get("dropReason"),
    digestVerdict: params.get("digestVerdict"),
    onlyDropped: params.get("onlyDropped") !== "false",
    limit: Number(params.get("limit") || 200),
  });

  const channelRows = await prisma.paperSignalCandidate.findMany({
    distinct: ["channelId"],
    select: { channelId: true, channelName: true },
  });
  const channels = channelRows
    .map((row) => ({ channelId: row.channelId, channelName: row.channelName }))
    .sort((a, b) => (a.channelName ?? a.channelId).localeCompare(b.channelName ?? b.channelId, "zh-CN"));

  // 汇总缺口与失败原因（#136）：管理端要能直接看到「哪些频道当日没有汇总、为什么」。
  const [digestGaps, digestFailures] = await Promise.all([
    readIntradayDigestGaps().catch(() => null),
    readChannelDigestFailures("intraday").catch(() => null),
  ]);

  return NextResponse.json({ ...result, channels, digestGaps, digestFailures });
}