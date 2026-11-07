import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import {
  beijingDayLabel,
  generateDailyRecap,
  readDailyRecap,
} from "@/lib/daily-recap";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const dateParam = req.nextUrl.searchParams.get("date");
  const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : undefined;
  const force = req.nextUrl.searchParams.get("force") === "1";

  // 幂等：当天已经生成过就直接跳过，不重复调模型。
  //
  // 原来这个任务每天只跑一次（15:50），生成失败那天就没有复盘了 ——
  // 2026-11-06 那份空报告就是这么留下的，一整天没人发现。
  // 现在 cron 在收盘后每小时跑一次，失败会在当晚补上。
  if (!force) {
    const existing = await readDailyRecap(date ?? beijingDayLabel());
    if (existing) {
      return NextResponse.json({
        ok: true,
        skipped: true,
        reason: "already_generated",
        date: existing.date,
        finishedAt: new Date().toISOString(),
      });
    }
  }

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
