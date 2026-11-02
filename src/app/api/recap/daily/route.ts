import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getDailyRecap } from "@/lib/daily-recap";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET /api/recap/daily?date=YYYY-MM-DD
 * 盘后复盘(登录可用,非 VIP)。默认取当天;当天尚未生成且已收盘则现生成。
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const dateParam = req.nextUrl.searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;

  try {
    const report = await getDailyRecap({ date });
    if (!report) {
      return NextResponse.json(
        { error: "not_ready", message: "盘后复盘尚未生成（收盘后开放）" },
        { status: 404 },
      );
    }
    await logAiCall(session.user.id, "daily_recap", { date: report.date });
    return NextResponse.json(report, {
      headers: { "Cache-Control": "private, max-age=120" },
    });
  } catch {
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
