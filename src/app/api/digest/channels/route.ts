import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { listDigestChannels, parseDigestWindowScope } from "@/lib/personal-digest";
import { logAiCall } from "@/lib/ai-usage-log";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const scope = parseDigestWindowScope(req.nextUrl.searchParams.get("scope"));
  const list = await listDigestChannels(session.user.id, scope);
  await logAiCall(session.user.id, "personal_digest", {
    scope,
    subscribed: list.subscribedCount,
    withContent: list.channels.length,
  });
  return NextResponse.json(list, { headers: { "Cache-Control": "private, no-store" } });
}
