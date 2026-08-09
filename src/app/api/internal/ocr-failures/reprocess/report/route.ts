import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { reportInternalOcrReprocessResult } from "@/lib/admin-ocr-reprocess";

export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as {
    requestId?: string;
    status?: string;
    errorMessage?: string;
  } | null;

  const requestId = String(body?.requestId || "").trim();
  const status = String(body?.status || "").trim();
  if (!requestId || !["success", "failed", "cancelled"].includes(status)) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }

  const request = await reportInternalOcrReprocessResult(
    requestId,
    status as "success" | "failed" | "cancelled",
    body?.errorMessage,
  );
  return NextResponse.json({ request });
}
