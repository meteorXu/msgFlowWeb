import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getOrGenerateResearchDigest,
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
  const digest = await readResearchDigestFromCache(key);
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

  const force = req.nextUrl.searchParams.get("force") === "1";
  const result = await getOrGenerateResearchDigest({ force });
  const status = result.ok ? 200 : result.digest ? 207 : 500;
  logInfo("research_digest_api", "post_completed", {
    reqId,
    force,
    status,
    ok: result.ok,
    error: result.error,
    regenerated: result.regenerated,
    hasDigest: Boolean(result.digest),
    model: result.digest?.model,
  });

  return NextResponse.json(result, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
