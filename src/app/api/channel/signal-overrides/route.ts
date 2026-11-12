import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import {
  clearOverride,
  isOverrideKind,
  setOverride,
} from "@/lib/signal-overrides";

export const dynamic = "force-dynamic";

/**
 * 管理员改判一条消息的信号分类。
 *
 * POST   { messageId, kind }  改判（kind = plan|review|buy|sell|noise）
 * DELETE { messageId }        撤销改判，回到规则判定
 *
 * 只有管理员能改 —— 改判会直接影响所有人看到的盘前计划/盘中交易。
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (session?.user?.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  let payload: { messageId?: string; kind?: unknown };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const messageId = typeof payload.messageId === "string" ? payload.messageId.trim() : "";
  const kind = payload.kind;
  if (!messageId || !isOverrideKind(kind)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    await setOverride(messageId, kind, userId);
    return NextResponse.json({ ok: true, messageId, kind });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (session?.user?.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const messageId = req.nextUrl.searchParams.get("messageId")?.trim() ?? "";
  if (!messageId) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    await clearOverride(messageId);
    return NextResponse.json({ ok: true, messageId, cleared: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}
