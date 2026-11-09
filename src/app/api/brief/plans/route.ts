import { NextResponse } from "next/server";
import { getPlanMessages } from "@/lib/plan-messages";

export const dynamic = "force-dynamic";

/**
 * GET /api/brief/plans
 *
 * 盘前计划 / 复盘的消息，按 channel 分组，原样返回。
 * 页面在 /brief/today 上按频道展示这些原话。
 */
export async function GET() {
  try {
    const result = await getPlanMessages();
    return NextResponse.json(result);
  } catch (error) {
    console.error("[brief/plans] failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
