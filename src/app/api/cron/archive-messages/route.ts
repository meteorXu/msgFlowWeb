import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { archiveResearchMessages } from "@/lib/message-history";
import { cleanupExpiredRegistrationCodes } from "@/lib/registration";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const retentionDays = Number(req.nextUrl.searchParams.get("retentionDays") ?? 7);
  const batchSize = Number(req.nextUrl.searchParams.get("batchSize") ?? 500);
  const dryRun = req.nextUrl.searchParams.get("dryRun") === "1";
  const result = await archiveResearchMessages({ retentionDays, batchSize, dryRun });
  const expiredRegistrationCodeCount = dryRun ? 0 : await cleanupExpiredRegistrationCodes();

  return NextResponse.json({
    ...result,
    expiredRegistrationCodeCount,
    startedAt: new Date().toISOString(),
  });
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
