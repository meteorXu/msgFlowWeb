import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { enrichChannelProfiles } from "@/lib/channel-profile-enrichment";

/**
 * POST /api/admin/channels/enrich-profiles
 *
 * 批量补齐频道资料（描述 / 投资风格标签 / 图标）。
 *
 * 可续跑：每次只补 batchSize 个还缺描述的频道，返回剩余数量，
 * 管理员在页面上反复调用直到 remaining 为 0。
 * 这样做是因为一次补齐上百个频道要跑好几分钟，不能塞在一个 HTTP 请求里。
 */
export async function POST(req: Request) {
  // Allow either the admin session or the cron bearer so the enrichment can be
  // scheduled; new channels then get their style/description automatically.
  const cronError = requireBearerSecret(req as never, "CRON_SECRET");
  const adminId = cronError ? await verifyAdminToken() : "cron";
  if (cronError && !adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const batchSize = Number(body?.batchSize);
    const result = await enrichChannelProfiles(
      Number.isFinite(batchSize) && batchSize > 0 ? Math.floor(batchSize) : 5,
    );

    // 补完资料后让采集侧重新分组 —— 档位可能也跟着变了。
    if (result.remaining === 0) {
      const { notifyTradingChannelSync } = await import("@/lib/trading-channel-sync");
      await notifyTradingChannelSync("channel-profiles-enriched");
    }

    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to enrich channel profiles:", error);
    return NextResponse.json({ error: "Failed to enrich profiles" }, { status: 500 });
  }
}
