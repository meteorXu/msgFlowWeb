import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { loadArchivedOrLive } from "@/lib/archive-view";
import { readArchivedPlanFor } from "@/lib/channel-archive";
import { getPlanMessages } from "@/lib/plan-messages";
import { getVisibleChannelIds } from "@/lib/subscription-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/brief/plans
 *
 * 盘前计划 / 复盘的消息，按 channel 分组，原样返回。
 * 页面在 /brief/today 上按频道展示这些原话。
 */
export async function GET(req: NextRequest) {
  // 频道内容是付费的 —— 匿名不能拿到。
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const userId = session.user.id;
  const isVip = session.user.isVip === true;
  // 带 date 就是查历史归档。
  //
  // **查不到就 404，不要退回实时数据** —— 拿别的日期的实时数据顶上，
  // 等于显示的是当天而不是用户选的那天。
  const date = req.nextUrl.searchParams.get("date");
  try {
    const channelIds = await getVisibleChannelIds(userId, isVip);
    const lookup = await loadArchivedOrLive(
      date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      false,
      (value) => readArchivedPlanFor(value, channelIds),
      () => getPlanMessages(userId, isVip),
    );
    if (lookup.source === "missing") {
      return NextResponse.json(
        { error: "not_archived", date, message: "这一天没有盘前计划的归档" },
        { status: 404 },
      );
    }
    return NextResponse.json(lookup.payload);
  } catch (error) {
    console.error("[brief/plans] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
