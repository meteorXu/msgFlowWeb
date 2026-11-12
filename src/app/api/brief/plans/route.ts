import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readArchivedPlan } from "@/lib/channel-archive";
import { getPlanMessages } from "@/lib/plan-messages";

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
  // 带 date 就是查历史归档（每个交易日 09:00 落的那份快照）
  const date = req.nextUrl.searchParams.get("date");
  try {
    const result =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? ((await readArchivedPlan(date)) ?? (await getPlanMessages(userId, isVip)))
        : await getPlanMessages(userId, isVip);
    return NextResponse.json(result);
  } catch (error) {
    console.error("[brief/plans] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
