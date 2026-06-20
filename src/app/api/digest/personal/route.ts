import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getPersonalDigest } from "@/lib/personal-digest";

export const dynamic = "force-dynamic";

// GET /api/digest/personal — AI 个性化早晚报(按当前登录用户订阅生成)。
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  return NextResponse.json(await getPersonalDigest(session.user.id), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
