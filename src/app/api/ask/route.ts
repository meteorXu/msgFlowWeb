import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { askHaijing } from "@/lib/ask-haijing";
import { logAiCall } from "@/lib/ai-usage-log";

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
  await logAiCall(session.user.id, "ask_haijing", {
    q: question.slice(0, 60),
    grounded: answer.grounded,
    blocked: answer.blocked === true,
  });
  return NextResponse.json(answer);
}
