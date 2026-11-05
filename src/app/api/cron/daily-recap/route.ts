import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { generateDailyRecap } from "@/lib/daily-recap";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const dateParam = req.nextUrl.searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;

  try {
    const report = await generateDailyRecap(date, "cron");
    return NextResponse.json({
      ok: true,
      date: report.date,
      title: report.title,
      sentimentScore: report.sentiment.score,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "failed";
    // 非交易日（周末、法定假期）不是故障 —— 跳过就是正确行为，
    // 不该在 cron 监控里报成失败。
    if (message === "daily_recap_not_trading_day") {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "not_a_trading_day",
        date,
        finishedAt: new Date().toISOString(),
      });
    }
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
