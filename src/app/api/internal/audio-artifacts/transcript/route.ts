import { createHash } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";
import { logError, logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

type TranscriptChunkInput = {
  sequence?: number;
  startSec?: number | null;
  endSec?: number | null;
  text?: string;
  status?: string;
  errorMessage?: string | null;
};

type TranscriptPayload = {
  linkId?: string;
  messageId?: string;
  transcript?: string;
  chunks?: TranscriptChunkInput[];
  model?: string;
  provider?: string;
  durationSec?: number | null;
  sourceBytes?: number | null;
  normalizedBytes?: number | null;
};

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function POST(req: NextRequest) {
  const reqId = requestId("audio_transcript");
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const payload = await req.json() as TranscriptPayload;
    const linkId = payload.linkId?.trim();
    const messageId = payload.messageId?.trim();
    const transcript = payload.transcript?.trim() ?? "";
    if (!linkId || !messageId || !transcript) {
      return NextResponse.json(
        { error: "invalid_payload" },
        { status: 400, headers: { "Cache-Control": "no-store" } },
      );
    }

    const link = await prisma.messageLink.findFirst({
      where: { id: linkId, messageId },
      select: { id: true, messageId: true },
    });
    if (!link) {
      return NextResponse.json(
        { error: "link_not_found" },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    const now = new Date();
    const sourceHash = hashText(transcript);
    const meta = JSON.stringify({
      durationSec: payload.durationSec ?? null,
      sourceBytes: payload.sourceBytes ?? null,
      normalizedBytes: payload.normalizedBytes ?? null,
      chunkCount: payload.chunks?.length ?? 0,
    });

    await prisma.$transaction(async (tx) => {
      await tx.messageArtifact.deleteMany({
        where: {
          linkId,
          kind: "audio_transcript_chunk",
        },
      });

      const existing = await tx.messageArtifact.findFirst({
        where: { linkId, kind: "audio_transcript" },
        select: { id: true },
      });
      if (existing) {
        await tx.messageArtifact.update({
          where: { id: existing.id },
          data: {
            status: "success",
            rawText: transcript,
            content: null,
            model: payload.model ?? null,
            provider: payload.provider ?? "openai",
            sourceHash,
            meta,
            errorMessage: null,
            finishedAt: now,
          },
        });
      } else {
        await tx.messageArtifact.create({
          data: {
            messageId,
            linkId,
            kind: "audio_transcript",
            status: "success",
            rawText: transcript,
            model: payload.model ?? null,
            provider: payload.provider ?? "openai",
            sourceHash,
            meta,
            startedAt: now,
            finishedAt: now,
          },
        });
      }

      const chunkRows = (payload.chunks ?? [])
        .map((chunk, index) => ({
          messageId,
          linkId,
          kind: "audio_transcript_chunk",
          status: chunk.status === "failed" ? "failed" : "success",
          rawText: chunk.text?.trim() || null,
          model: payload.model ?? null,
          provider: payload.provider ?? "openai",
          sequence: Number.isFinite(chunk.sequence) ? Number(chunk.sequence) : index,
          startSec: typeof chunk.startSec === "number" ? chunk.startSec : null,
          endSec: typeof chunk.endSec === "number" ? chunk.endSec : null,
          errorMessage: chunk.errorMessage ?? null,
          sourceHash: chunk.text ? hashText(chunk.text) : null,
          startedAt: now,
          finishedAt: now,
        }))
        .filter((chunk) => chunk.rawText || chunk.status === "failed");
      if (chunkRows.length > 0) {
        await tx.messageArtifact.createMany({ data: chunkRows });
      }
    });

    logInfo("audio_artifacts_api", "transcript_saved", {
      reqId,
      linkId,
      messageId,
      transcriptLength: transcript.length,
      chunkCount: payload.chunks?.length ?? 0,
      model: payload.model,
    });

    return NextResponse.json(
      { ok: true, transcriptLength: transcript.length, chunkCount: payload.chunks?.length ?? 0 },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    logError("audio_artifacts_api", "transcript_failed", error, { reqId });
    return NextResponse.json(
      { error: "internal_error" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
