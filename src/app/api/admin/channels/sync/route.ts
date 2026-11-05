import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseChatIds } from "@/lib/admin-channel-form";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { normalizePollTier } from "@/lib/poll-tier";

/**
 * GET /api/admin/channels/sync
 *
 * Returns all active channels in the format expected by msgflowtrading's sync_config.json.
 *
 * 这个接口会返回全部频道的飞书 chat_id —— 属于敏感清单，必须鉴权。
 * 采集 worker 侧通过 Authorization: Bearer 传入凭据（INGEST_SECRET，
 * 与 /api/ingest 同一把；或在部署侧配置了 MSGFLOWTRADING_SYNC_TOKEN 时用那把）。
 */
export async function GET(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "MSGFLOWTRADING_SYNC_TOKEN",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  try {
    const channels = await prisma.channel.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "asc" },
    });

    const tasks = channels.map((channel) => {
      const chatIds = parseChatIds(channel.feishuChatIds);

      return {
        group_name: channel.name,
        channelUuid: channel.id,
        init_time: channel.initTime || "2026-10-12 00:00:00",
        chat_ids: chatIds,
        webhooks: [],
        interval_windows: [],
        enable: channel.isActive,
        fail_count: 0,
        ocr_enabled: channel.ocrEnabled,
        // 拉取档位:worker 据此把频道分到高频/常规/低频三条独立通道。
        poll_tier: normalizePollTier(channel.pollTier),
      };
    });

    return NextResponse.json({ tasks });
  } catch (error) {
    console.error("Failed to generate sync config:", error);
    return NextResponse.json(
      { error: "Failed to generate sync config" },
      { status: 500 }
    );
  }
}
