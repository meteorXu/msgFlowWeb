import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import {
  beijingDayLabel,
  generateDailyRecap,
  isDegenerateRecap,
  readLatestDailyRecap,
} from "@/lib/daily-recap";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/daily-recap-repair
 *
 * 补生成：检查最近一份已落库的复盘，残缺就重新生成。
 *
 * 什么是"残缺"：一份结论都没有。提示词要求 conclusions 恰好 3 条，
 * 一条都没有就说明当初生成时输出被截断、或者 JSON 解析失败后落了一份默认值。
 * 这种报告看起来是成功的（标题、页脚、版式都在），但内容是空的 ——
 * 比没有报告更糟，因为它不会被任何检查发现。
 * 2026-11-06 那份就是这么空了一整天的。
 *
 * 单独一个任务、每天跑一次就够了：补生成是兜底，不是实时需求。
 * 而生成任务在收盘后每 3 小时重试一次，覆盖了「当天没生成出来」的情况。
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  try {
    const latest = await readLatestDailyRecap();
    if (!latest) {
      return NextResponse.json({ ok: true, repaired: false, reason: "no_report" });
    }

    // 只修当天的。
    //
    // 行情接口（指数、涨跌家数）只给**最新交易日**的数据，历史日期重建出来的
    // 报告会把今天的行情写进那天的报告 —— 比空着更糟。
    // 历史日期的复盘如果坏了，只能等下一个交易日的复盘把它顶掉。
    const today = beijingDayLabel();
    if (latest.report.date !== today) {
      return NextResponse.json({
        ok: true,
        repaired: false,
        reason: "not_today",
        date: latest.report.date,
        detail: "历史日期的复盘不能重建（行情接口只提供最新交易日的数据）",
      });
    }
    if (!isDegenerateRecap(latest.report)) {
      return NextResponse.json({
        ok: true,
        repaired: false,
        reason: "healthy",
        date: latest.report.date,
      });
    }

    console.warn(
      `[daily-recap] 最近的复盘 ${latest.report.date} 是残缺的，重新生成`,
    );
    const report = await generateDailyRecap(latest.report.date, "cron-repair");
    return NextResponse.json({
      ok: true,
      repaired: true,
      date: report.date,
      title: report.title,
      sentimentScore: report.sentiment.score,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
