import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { briefKeyForDate, getOrGenerateTodayBrief } from "@/lib/brief";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const forceParam = req.nextUrl.searchParams.get("force");
  const force = forceParam == null ? true : forceParam === "1";
  const key = briefKeyForDate();
  const startedAt = new Date().toISOString();
  const result = await getOrGenerateTodayBrief({ force, trigger: "cron" });

  return NextResponse.json({
    ok: result.ok,
    key,
    startedAt,
    finishedAt: new Date().toISOString(),
    regenerated: result.regenerated,
    model: result.brief?.model ?? null,
    inputTokens: result.brief?.inputTokens ?? 0,
    outputTokens: result.brief?.outputTokens ?? 0,
    cost: result.brief?.cost ?? 0,
    error: result.error ?? null,
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
