import { NextRequest, NextResponse } from "next/server";
import { saveAudioTranscript, type TranscriptPayload } from "@/lib/audio-transcript-service";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { logError, logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const reqId = requestId("audio_transcript");
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  try {
    const payload = await req.json() as TranscriptPayload;
    const result = await saveAudioTranscript(payload);

    if (!result.ok) {
      const status = result.error === "link_not_found" ? 404 : 400;
      return NextResponse.json({ error: result.error }, { status, headers: NO_STORE });
    }

    logInfo("audio_artifacts_api", "transcript_saved", {
      reqId,
      linkId: result.linkId,
      messageId: result.messageId,
      transcriptLength: result.transcriptLength,
      chunkCount: result.chunkCount,
      model: result.model,
    });

    return NextResponse.json(
      { ok: true, transcriptLength: result.transcriptLength, chunkCount: result.chunkCount },
      { headers: NO_STORE },
    );
  } catch (error) {
    logError("audio_artifacts_api", "transcript_failed", error, { reqId });
    return NextResponse.json(
      { error: "internal_error" },
      { status: 500, headers: NO_STORE },
    );
  }
}
