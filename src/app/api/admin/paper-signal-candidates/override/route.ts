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
import {
  OverrideTargetsError,
  getOverrideTargetCandidates,
  overrideTargetsHttpStatus,
  resolveOverrideTargetsJson,
  toOccurrencePayload,
} from "@/lib/signal-override-targets-service";

export const dynamic = "force-dynamic";

function targetErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof SignalOverrideTargetError)) return null;
  return NextResponse.json({ error: error.message }, { status: 404 });
}

function overrideTargetsErrorResponse(error: unknown): NextResponse | null {
  if (!(error instanceof OverrideTargetsError)) return null;
  return NextResponse.json(
    { error: error.message, ...(error.details ?? {}) },
    { status: overrideTargetsHttpStatus(error) },
  );
}

/**
 * 待确认队列里的歧义标的选择（#137）。
 *
 * GET ?messageId=&kind=buy|sell —— 返回候选，鉴权走管理台 adminToken。
 */
export async function GET(req: NextRequest) {
  const actor = await resolveAdminRequestActor();
  if (!actor) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }

  const messageId = req.nextUrl.searchParams.get("messageId")?.trim() ?? "";
  const kindRaw = req.nextUrl.searchParams.get("kind");
  if (!messageId || !isOverrideKind(kindRaw)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    const target = await resolveSignalOverrideTarget(messageId);
    const candidates = await getOverrideTargetCandidates(target.messageId, kindRaw);
    return NextResponse.json({
      ok: true,
      messageId: candidates.messageId,
      channelId: candidates.channelId,
      sourceHash: candidates.sourceHash,
      fromHistory: candidates.fromHistory,
      occurrences: candidates.occurrences.map(toOccurrencePayload),
    });
  } catch (error) {
    const targetResponse = targetErrorResponse(error);
    if (targetResponse) return targetResponse;
    const serviceResponse = overrideTargetsErrorResponse(error);
    if (serviceResponse) return serviceResponse;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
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

  let payload: { messageId?: string; kind?: unknown; sourceHash?: unknown; targets?: unknown };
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
    const targetsJson = await resolveOverrideTargetsJson(target.messageId, kind, {
      sourceHash: payload.sourceHash,
      targets: payload.targets,
    });
    const rebuildJob = await setOverrideAndEnqueue(
      target.messageId,
      kind,
      actor.id,
      target.channelId,
      target.ingestedAt,
      targetsJson,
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
      targetCount: targetsJson ? (JSON.parse(targetsJson) as { targets?: unknown[] }).targets?.length ?? 0 : 0,
    });
  } catch (error) {
    const response = targetErrorResponse(error);
    if (response) return response;
    const serviceResponse = overrideTargetsErrorResponse(error);
    if (serviceResponse) return serviceResponse;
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