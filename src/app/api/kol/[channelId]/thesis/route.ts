/**
 * /api/kol/[channelId]/thesis - A 视角 API。
 *
 * GET ?days=30&top=10
 */

import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { canAccessChannel } from "@/lib/channel-access";
import { computeKolThesis } from "@/lib/kol-thesis";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { channelId } = await params;
  const allowed = await canAccessChannel(session.user.id, channelId, session.user.isVip);
  if (!allowed) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const days = Math.min(180, Math.max(1, Number(req.nextUrl.searchParams.get("days") ?? 7)));
  const top = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("top") ?? 10)));
  const result = await computeKolThesis(channelId, days, top);
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
}
