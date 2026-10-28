import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getKolChannelView, isSubscribedKolChannel } from "@/lib/kol-compare";
import { logAiCall } from "@/lib/ai-usage-log";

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

  const { channelId } = await params;
  try {
    if (!await isSubscribedKolChannel(session.user.id, channelId)) {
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
