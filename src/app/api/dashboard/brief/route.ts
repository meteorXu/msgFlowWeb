/**
 * /api/dashboard/brief - 读取今日盘前早知道。
 *
 * 不调 LLM，只读 SystemSettings.brief_yyyymmdd。
 * 没生成过则返回 200，由前端展示空态并提示等待 09:00 cron。
 */

import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readBriefFromCache, briefKeyForDate } from "@/lib/brief";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const key = briefKeyForDate();
  const brief = await readBriefFromCache(key);
  if (!brief) {
    return NextResponse.json(
      { key, brief: null, message: "今日 brief 尚未生成，09:00 后刷新" },
      { status: 200 },
    );
  }

  return NextResponse.json({ key, brief });
}
