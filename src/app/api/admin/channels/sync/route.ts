import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseChatIds } from "@/lib/admin-channel-form";

/**
 * GET /api/admin/channels/sync
 *
 * Returns all active channels in the format expected by msgflowtrading's sync_config.json.
 * No auth required - this endpoint is called by the msgflowtrading worker on the server.
 */
export async function GET() {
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
