import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { askHaijing } from "@/lib/ask-haijing";

export const dynamic = "force-dynamic";

// POST /api/ask { question } — 问海鲸 RAG 问答(登录可用,非 VIP)。
export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const body = (await req.json().catch(() => null)) as { question?: string } | null;
  const question = String(body?.question ?? "").trim();
  if (question.length < 2) {
    return NextResponse.json({ error: "question_too_short", message: "问题太短啦,具体点试试" }, { status: 400 });
  }
  const answer = await askHaijing(question);
  return NextResponse.json(answer);
}
