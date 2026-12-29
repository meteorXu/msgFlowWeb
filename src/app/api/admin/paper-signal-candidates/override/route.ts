import { NextRequest, NextResponse } from "next/server";
import { resolveAdminRequestActor } from "@/lib/admin-request-auth";
import {
  clearOverrideAndEnqueue,
  isOverrideKind,
  setOverrideAndEnqueue,
} from "@/lib/signal-overrides";
import {
  SignalOverrideTargetError,
  resolveSignalOverrideTarget,
} from "@/lib/signal-override-target";

export const dynamic = "force-dynamic";

function targetErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof SignalOverrideTargetError)) return null;
  return NextResponse.json({ error: error.message }, { status: 404 });
}

/**
 * 待确认队列的一键改判（#130）。
 *
 * 与 /api/channel/signal-overrides 完全同一套写入与重放路径：
 * SignalOverride upsert + enqueuePaperRebuild（既有重放/刷新路径），
 * 这里只把鉴权放宽到管理台 adminToken 身份。
 *
 * POST   { messageId, kind }  改判
 * DELETE ?messageId=          撤销改判，回到规则判定
 */
export async function POST(req: NextRequest) {
  const actor = await resolveAdminRequestActor();
  if (!actor) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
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
    const target = await resolveSignalOverrideTarget(messageId);
    const rebuildJob = await setOverrideAndEnqueue(
      target.messageId,
      kind,
      actor.id,
      target.channelId,
      target.ingestedAt,
    );
    return NextResponse.json({
      ok: true,
      messageId: target.messageId,
      channelId: target.channelId,
      normalizedFromHistory: target.inputWasHistoryRow,
      removedStaleOverride: target.removedStaleOverride,
      rebuildJob,
      refreshQueued: true,
      refreshScheduled: true,
      kind,
    });
  } catch (error) {
    const response = targetErrorResponse(error);
    if (response) return response;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest) {
  const actor = await resolveAdminRequestActor();
  if (!actor) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const messageId = req.nextUrl.searchParams.get("messageId")?.trim() ?? "";
  if (!messageId) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    const target = await resolveSignalOverrideTarget(messageId);
    const rebuildJob = await clearOverrideAndEnqueue(
      target.messageId,
      target.channelId,
      target.ingestedAt,
    );
    return NextResponse.json({
      ok: true,
      messageId: target.messageId,
      channelId: target.channelId,
      normalizedFromHistory: target.inputWasHistoryRow,
      removedStaleOverride: target.removedStaleOverride,
      rebuildJob,
      refreshQueued: true,
      refreshScheduled: true,
      cleared: true,
    });
  } catch (error) {
    const response = targetErrorResponse(error);
    if (response) return response;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}