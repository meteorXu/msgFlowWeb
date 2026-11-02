import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getKolCompare, listKolCompareChannels } from "@/lib/kol-compare";
import { logAiCall } from "@/lib/ai-usage-log";
import {
  aiRateLimitHeaders,
  consumeAiRateLimit,
  KOL_COMPARE_RATE_LIMIT,
} from "@/lib/ai-rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const limit = await consumeAiRateLimit(session.user.id, KOL_COMPARE_RATE_LIMIT);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited", retryAfterSec: limit.retryAfterSec },
      { status: 429, headers: aiRateLimitHeaders(limit) },
    );
  }

  try {
    const list = await listKolCompareChannels();
    return NextResponse.json(list, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("kol-compare channel list error:", error);
    return NextResponse.json({ error: "kol_compare_failed" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  try {
    const body = await req.json() as { channelIds?: unknown };
    if (!Array.isArray(body.channelIds) || body.channelIds.some((id) => typeof id !== "string")) {
      return NextResponse.json({ error: "invalid_channel_ids" }, { status: 400 });
    }

    const result = await getKolCompare(session.user.id, body.channelIds as string[]);
    await logAiCall(session.user.id, "kol_compare", {
      found: result.found,
      channels: result.completedChannelCount,
      comparisonReady: result.comparisonReady,
    });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("kol-compare aggregation error:", error);
    return NextResponse.json({ error: "kol_compare_failed" }, { status: 500 });
  }
}
