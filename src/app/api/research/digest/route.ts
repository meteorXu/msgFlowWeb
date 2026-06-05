import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  getOrGenerateResearchDigest,
  readResearchDigestFromCache,
  researchDigestKeyForDate,
} from "@/lib/research-digest";

export const dynamic = "force-dynamic";

async function requireVip() {
  const session = await auth();
  if (!session?.user) {
    return { ok: false as const, response: NextResponse.json({ error: "unauthenticated" }, { status: 401 }) };
  }
  if (!session.user.isVip) {
    return { ok: false as const, response: NextResponse.json({ error: "vip_required" }, { status: 403 }) };
  }
  return { ok: true as const };
}

export async function GET() {
  const gate = await requireVip();
  if (!gate.ok) return gate.response;

  const key = researchDigestKeyForDate();
  const digest = await readResearchDigestFromCache(key);
  return NextResponse.json(
    { key, digest },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const gate = await requireVip();
  if (!gate.ok) return gate.response;

  const force = req.nextUrl.searchParams.get("force") === "1";
  const result = await getOrGenerateResearchDigest({ force });
  const status = result.ok ? 200 : result.digest ? 207 : 500;

  return NextResponse.json(result, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
