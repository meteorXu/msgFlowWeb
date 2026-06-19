import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { recomputeAndPersistWordClouds, WORD_CLOUD_SCOPES } from "@/lib/wordcloud";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "CRON_SECRET");
  if (authError) return authError;

  try {
    const { clouds, updatedAt } = await recomputeAndPersistWordClouds();
    const wordCounts = Object.fromEntries(
      WORD_CLOUD_SCOPES.map((scope) => [scope, clouds[scope]?.length ?? 0]),
    );

    return NextResponse.json({
      success: true,
      wordCount: wordCounts.market ?? 0,
      wordCounts,
      updatedAt,
    });
  } catch (error) {
    console.error("[wordcloud-cron] recompute failed:", error);
    return NextResponse.json({ error: "recompute failed" }, { status: 500 });
  }
}
