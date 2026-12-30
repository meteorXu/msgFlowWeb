import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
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
 * 列出这条消息里需要管理员确认的歧义股票简称（仅 admin）。
 *
 * GET ?messageId=&kind=buy|sell
 * 返回 { messageId, sourceHash, occurrences: [{ start, end, hintText, action,
 * candidates: [{ code, name }] }] }。
 */
export async function GET(req: NextRequest) {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (session?.user?.role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const messageId = req.nextUrl.searchParams.get("messageId")?.trim() ?? "";
  const kindRaw = req.nextUrl.searchParams.get("kind");
  if (!messageId || !isOverrideKind(kindRaw)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  try {
    // Resolve the canonical id first so a MessageHistory row id is accepted.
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
    // Validated before the upsert: a stale source or a forged candidate must
    // not touch the override or enqueue a rebuild that would trade a guess.
    const targetsJson = await resolveOverrideTargetsJson(target.messageId, kind, {
      sourceHash: payload.sourceHash,
      targets: payload.targets,
    });
    const rebuildJob = await setOverrideAndEnqueue(
      target.messageId,
      kind,
      userId,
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
      // Compatibility alias: queued, not completed.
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
