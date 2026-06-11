import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import { listResearchSourceOverview } from "@/lib/research-sources";
import { logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";

export async function GET() {
  const reqId = requestId("research_sources_get");
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!session.user.isVip) {
    return NextResponse.json({ error: "vip_required" }, { status: 403 });
  }

  const overview = await cachedJson("api:research:sources:v1", 30, listResearchSourceOverview);
  logInfo("research_sources_api", "get_completed", {
    reqId,
    channelCount: overview.channels.length,
    dayCount: overview.timeline.length,
  });

  return NextResponse.json(overview, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
