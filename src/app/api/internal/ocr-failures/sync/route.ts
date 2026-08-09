import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { syncOcrFailureEvents, type OcrFailureSyncEventInput } from "@/lib/admin-ocr-reprocess";

export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as { events?: OcrFailureSyncEventInput[] } | null;
  const events = Array.isArray(body?.events) ? body.events : [];
  const result = await syncOcrFailureEvents(events);
  return NextResponse.json(result);
}
