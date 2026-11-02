import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getKolChannelView, isAvailableKolChannel } from "@/lib/kol-compare";
import { logAiCall } from "@/lib/ai-usage-log";
import {
  aiRateLimitHeaders,
  consumeAiRateLimit,
  KOL_CHANNEL_RATE_LIMIT,
} from "@/lib/ai-rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const limit = await consumeAiRateLimit(session.user.id, KOL_CHANNEL_RATE_LIMIT);
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "rate_limited", retryAfterSec: limit.retryAfterSec },
      { status: 429, headers: aiRateLimitHeaders(limit) },
    );
  }

  const { channelId } = await params;
  try {
    if (!await isAvailableKolChannel(channelId)) {
      return NextResponse.json({ error: "channel_not_available" }, { status: 404 });
    }

    const result = await getKolChannelView(channelId);
    await logAiCall(session.user.id, "kol_compare_channel", {
      channelId,
      found: result.found,
      sourceMessages: result.sourceMessageCount,
      inputChars: result.inputChars,
      inputTokens: result.inputTokens,
    });
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("kol-compare channel error:", {
      channelId,
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json({ error: "kol_compare_channel_failed" }, { status: 503 });
  }
}
