import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getKolCompare } from "@/lib/kol-compare";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

/**
 * GET /api/kol-compare — KOL观点对比（登录可用，非VIP）
 */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  try {
    const result = await getKolCompare(session.user.id);
    await logAiCall(session.user.id, "kol_compare", { found: result.found });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, max-age=120" },
    });
  } catch (error) {
    console.error("kol-compare error:", error);
    return NextResponse.json(
      { error: "kol_compare_failed" },
      { status: 500 }
    );
  }
}
