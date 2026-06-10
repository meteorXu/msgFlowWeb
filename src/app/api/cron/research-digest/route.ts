import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { getOrGenerateResearchDigest, researchDigestKeyForDate } from "@/lib/research-digest";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const forceParam = req.nextUrl.searchParams.get("force");
  const force = forceParam == null ? true : forceParam === "1";
  const key = researchDigestKeyForDate();
  const startedAt = new Date().toISOString();
  const result = await getOrGenerateResearchDigest({ force, trigger: "cron" });

  return NextResponse.json({
    ok: result.ok,
    key,
    startedAt,
    finishedAt: new Date().toISOString(),
    regenerated: result.regenerated,
    model: result.digest?.model ?? null,
    messageCount: result.digest?.messageCount ?? 0,
    chunkCount: result.digest?.chunkCount ?? 0,
    inputTokens: result.digest?.inputTokens ?? 0,
    outputTokens: result.digest?.outputTokens ?? 0,
    cost: result.digest?.cost ?? 0,
    error: result.error ?? null,
  }, { status: result.ok ? 200 : 500 });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
