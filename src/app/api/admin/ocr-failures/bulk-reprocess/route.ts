import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { createAdminOcrReprocessRequests } from "@/lib/admin-ocr-reprocess";

export async function POST(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as { ids?: string[]; note?: string } | null;
  const ids = Array.isArray(body?.ids) ? body.ids : [];
  if (!ids.length) {
    return NextResponse.json({ error: "No OCR failure ids provided" }, { status: 400 });
  }

  const result = await createAdminOcrReprocessRequests(ids, adminId, body?.note);
  return NextResponse.json(result);
}
