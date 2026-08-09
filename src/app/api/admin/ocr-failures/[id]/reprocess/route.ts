import { NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { createAdminOcrReprocessRequest } from "@/lib/admin-ocr-reprocess";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const body = (await req.json().catch(() => null)) as { note?: string } | null;

  try {
    const result = await createAdminOcrReprocessRequest(id, adminId, body?.note);
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create OCR reprocess request";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
