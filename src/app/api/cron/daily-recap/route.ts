import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import {
  beijingDayLabel,
  generateDailyRecap,
  isDegenerateRecap,
  readDailyRecap,
  readLatestDailyRecap,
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

    // 自愈：当天没有可生成的复盘时（周末、节假日），检查最近一份已落库的
    // 复盘是不是残缺的 —— 一条结论都没有，说明当初生成时被截断或解析失败，
    // 重新生成一次。残缺报告比没有报告更糟：它看起来是成功的。
    const latest = await readLatestDailyRecap();
    if (latest && isDegenerateRecap(latest.report)) {
      const ageHours = (Date.now() - new Date(latest.report.asOf).getTime()) / 3_600_000;
      if (Number.isFinite(ageHours) && ageHours >= 2) {
        console.warn(
          `[daily-recap] 最近的复盘 ${latest.report.date} 是残缺的，重新生成`,
        );
        const repaired = await generateDailyRecap(latest.report.date, "cron-repair");
        return NextResponse.json({
          ok: true,
          repaired: true,
          date: repaired.date,
          title: repaired.title,
          sentimentScore: repaired.sentiment.score,
          finishedAt: new Date().toISOString(),
        });
      }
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
