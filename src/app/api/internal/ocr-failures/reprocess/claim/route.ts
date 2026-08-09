import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { claimInternalOcrReprocessRequests } from "@/lib/admin-ocr-reprocess";

export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as { limit?: number } | null;
  const requests = await claimInternalOcrReprocessRequests(Number(body?.limit) || 20);
  return NextResponse.json({ requests });
}
