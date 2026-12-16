import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * POST /api/internal/ocr-terminal-keys
 *
 * The collector asks which of the images it is about to queue are already
 * known to be gone at the source.
 *
 * One picture is carried by 176438 messages in 98 channels and was deleted
 * at the source, so every new message that carries it queued another OCR
 * attempt of a resource that can never be downloaded: 79846 failure events
 * for the same key, about 1300 wasted downloads a day.
 *
 * The answer is one indexed lookup over the image keys, and the collector
 * keeps the answer so it does not ask twice for the same picture.
 */
export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const body = (await req.json().catch(() => null)) as { imageKeys?: unknown } | null;
  const raw = Array.isArray(body?.imageKeys) ? body.imageKeys : [];
  const imageKeys = Array.from(
    new Set(raw.map((key) => (typeof key === "string" ? key.trim() : "")).filter(Boolean)),
  ).slice(0, 2000);

  if (imageKeys.length === 0) {
    return NextResponse.json(
      { terminalImageKeys: [] },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }

  const rows = await prisma.$queryRaw<Array<{ imageKey: string }>>`
    SELECT DISTINCT "imageKey"
    FROM "MessageImage"
    WHERE "imageKey" = ANY(${imageKeys}::text[])
      AND "ocrStatus" = 'resource_deleted'
  `;

  return NextResponse.json(
    { terminalImageKeys: rows.map((row) => row.imageKey) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
