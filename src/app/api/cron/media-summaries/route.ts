import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { processAudioLinkSummaries } from "@/lib/message-artifacts";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 20)));
  const startedAt = new Date().toISOString();
  const result = await processAudioLinkSummaries({ limit, trigger: "cron" });

  return NextResponse.json({
    ...result,
    startedAt,
    finishedAt: new Date().toISOString(),
  }, { status: result.ok ? 200 : 500 });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
