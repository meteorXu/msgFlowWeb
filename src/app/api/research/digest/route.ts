import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { cachedJson } from "@/lib/cache";
import {
  readResearchDigestFromCache,
  researchDigestKeyForDate,
} from "@/lib/research-digest";
import { logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";

async function requireVip() {
  const session = await auth();
  if (!session?.user) {
    return { ok: false as const, response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }) };
  }
  if (!session.user.isVip) {
    return { ok: false as const, response: NextResponse.json({ error: "vip_required" }, { status: 403 }) };
  }
  return { ok: true as const };
}

export async function GET() {
  const reqId = requestId("research_digest_get");
  const gate = await requireVip();
  if (!gate.ok) {
    logInfo("research_digest_api", "get_denied", { reqId, status: gate.response.status });
    return gate.response;
  }

  const key = researchDigestKeyForDate();
  const digest = await cachedJson(`api:research:digest:v1:${key}`, 60, () => readResearchDigestFromCache(key));
  logInfo("research_digest_api", "get_completed", {
    reqId,
    key,
    hasDigest: Boolean(digest),
    model: digest?.model,
  });
  return NextResponse.json(
    { key, digest },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const reqId = requestId("research_digest_post");
  const gate = await requireVip();
  if (!gate.ok) {
    logInfo("research_digest_api", "post_denied", { reqId, status: gate.response.status });
    return gate.response;
  }

  logInfo("research_digest_api", "post_disabled", { reqId, url: req.nextUrl.pathname });
  return NextResponse.json(
    { error: "manual_generation_disabled", message: "research digest is generated every 3 hours from the latest 24h research-channel window" },
    { status: 405, headers: { "Cache-Control": "private, no-store" } },
  );
}
