import { NextRequest, NextResponse } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { listAdminOcrFailures } from "@/lib/admin-ocr-reprocess";

export async function GET(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await listAdminOcrFailures({
    q: req.nextUrl.searchParams.get("q") ?? undefined,
    channelName: req.nextUrl.searchParams.get("channelName") ?? undefined,
    errorType: req.nextUrl.searchParams.get("errorType") ?? undefined,
    from: req.nextUrl.searchParams.get("from") ?? undefined,
    to: req.nextUrl.searchParams.get("to") ?? undefined,
    requestStatus: req.nextUrl.searchParams.get("requestStatus") ?? undefined,
    onlyActionable: req.nextUrl.searchParams.get("onlyActionable") !== "false",
    limit: Number(req.nextUrl.searchParams.get("limit") || 200),
  });

  return NextResponse.json(result);
}
