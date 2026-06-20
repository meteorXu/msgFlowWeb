import { createHash } from "crypto";
import { prisma } from "@/lib/db";

export type TranscriptChunkInput = {
  sequence?: number;
  startSec?: number | null;
  endSec?: number | null;
  text?: string;
  status?: string;
  errorMessage?: string | null;
};

export type TranscriptPayload = {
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

export type NormalizedTranscriptPayload = {
  linkId: string;
  messageId: string;
  transcript: string;
  chunks: TranscriptChunkInput[];
  model: string | null;
  provider: string;
  durationSec: number | null;
  sourceBytes: number | null;
  normalizedBytes: number | null;
};

export type SaveTranscriptResult =
  | { ok: true; transcriptLength: number; chunkCount: number; linkId: string; messageId: string; model: string | null }
  | { ok: false; error: "invalid_payload" | "link_not_found" };

type TranscriptChunkRow = {
  messageId: string;
  linkId: string;
  kind: string;
  status: string;
  rawText: string | null;
  model: string | null;
  provider: string;
  sequence: number;
  startSec: number | null;
  endSec: number | null;
  errorMessage: string | null;
  sourceHash: string | null;
  startedAt: Date;
  finishedAt: Date;
};

export function hashTranscriptText(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function normalizeTranscriptPayload(payload: TranscriptPayload): NormalizedTranscriptPayload | null {
  const linkId = payload.linkId?.trim();
  const messageId = payload.messageId?.trim();
  const transcript = payload.transcript?.trim() ?? "";
  if (!linkId || !messageId || !transcript) return null;

  return {
    linkId,
    messageId,
    transcript,
    chunks: Array.isArray(payload.chunks) ? payload.chunks : [],
    model: payload.model ?? null,
    provider: payload.provider ?? "openai",
    durationSec: payload.durationSec ?? null,
    sourceBytes: payload.sourceBytes ?? null,
    normalizedBytes: payload.normalizedBytes ?? null,
  };
}

export function buildTranscriptMeta(input: NormalizedTranscriptPayload): string {
  return JSON.stringify({
    durationSec: input.durationSec,
    sourceBytes: input.sourceBytes,
    normalizedBytes: input.normalizedBytes,
    chunkCount: input.chunks.length,
  });
}

export function buildTranscriptChunkRows(input: NormalizedTranscriptPayload, now: Date): TranscriptChunkRow[] {
  return input.chunks
    .map((chunk, index) => ({
      messageId: input.messageId,
      linkId: input.linkId,
      kind: "audio_transcript_chunk",
      status: chunk.status === "failed" ? "failed" : "success",
      rawText: chunk.text?.trim() || null,
      model: input.model,
      provider: input.provider,
      sequence: Number.isFinite(chunk.sequence) ? Number(chunk.sequence) : index,
      startSec: typeof chunk.startSec === "number" ? chunk.startSec : null,
      endSec: typeof chunk.endSec === "number" ? chunk.endSec : null,
      errorMessage: chunk.errorMessage ?? null,
      sourceHash: chunk.text ? hashTranscriptText(chunk.text) : null,
      startedAt: now,
      finishedAt: now,
    }))
    .filter((chunk) => chunk.rawText || chunk.status === "failed");
}

export async function saveAudioTranscript(payload: TranscriptPayload): Promise<SaveTranscriptResult> {
  const normalized = normalizeTranscriptPayload(payload);
  if (!normalized) return { ok: false, error: "invalid_payload" };

  const link = await prisma.messageLink.findFirst({
    where: { id: normalized.linkId, messageId: normalized.messageId },
    select: { id: true, messageId: true },
  });
  if (!link) return { ok: false, error: "link_not_found" };

  const now = new Date();
  const sourceHash = hashTranscriptText(normalized.transcript);
  const meta = buildTranscriptMeta(normalized);

  await prisma.$transaction(async (tx) => {
    await tx.messageArtifact.deleteMany({
      where: {
        linkId: normalized.linkId,
        kind: "audio_transcript_chunk",
      },
    });

    const existing = await tx.messageArtifact.findFirst({
      where: { linkId: normalized.linkId, kind: "audio_transcript" },
      select: { id: true },
    });
    if (existing) {
      await tx.messageArtifact.update({
        where: { id: existing.id },
        data: {
          status: "success",
          rawText: normalized.transcript,
          content: null,
          model: normalized.model,
          provider: normalized.provider,
          sourceHash,
          meta,
          errorMessage: null,
          finishedAt: now,
        },
      });
    } else {
      await tx.messageArtifact.create({
        data: {
          messageId: normalized.messageId,
          linkId: normalized.linkId,
          kind: "audio_transcript",
          status: "success",
          rawText: normalized.transcript,
          model: normalized.model,
          provider: normalized.provider,
          sourceHash,
          meta,
          startedAt: now,
          finishedAt: now,
        },
      });
    }

    const chunkRows = buildTranscriptChunkRows(normalized, now);
    if (chunkRows.length > 0) {
      await tx.messageArtifact.createMany({ data: chunkRows });
    }
  });

  return {
    ok: true,
    transcriptLength: normalized.transcript.length,
    chunkCount: normalized.chunks.length,
    linkId: normalized.linkId,
    messageId: normalized.messageId,
    model: normalized.model,
  };
}
