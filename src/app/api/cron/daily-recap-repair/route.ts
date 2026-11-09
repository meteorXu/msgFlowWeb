import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import {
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

    // 只在「这份报告的日期仍然是最新交易日」时才能重建。
    //
    // 行情接口（指数、涨跌家数）只给**最新交易日**的数据 —— 开盘之后
    // 再去重建昨天的报告，会把今天的行情写进昨天那份，比空着更糟。
    // 这个判断不靠"日期 == 今天"，而是靠 generateDailyRecap 里的交易日守卫：
    // 它拿行情自带的交易日期和要生成的日期比对，不一致就判定不是交易日。
    //
    // 于是：收盘后到次日开盘前，昨天的复盘是**可以**补的（行情还是昨天的），
    // 开盘之后自动跳过。原来这里硬拦「非当天」，结果就是 11-09 那份残缺的
    // 复盘永远补不回来 —— 用户看到的一直是空报告。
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
    let report;
    try {
      report = await generateDailyRecap(latest.report.date, "cron-repair");
    } catch (error) {
      const message = error instanceof Error ? error.message : "failed";
      if (message === "daily_recap_not_trading_day") {
        // 行情已经翻到下一个交易日了 —— 这份报告不能再用今天的行情重建。
        return NextResponse.json({
          ok: true,
          repaired: false,
          reason: "not_a_trading_day",
          date: latest.report.date,
          detail: "行情已切换到下一个交易日，这份报告不能重建",
        });
      }
      throw error;
    }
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
