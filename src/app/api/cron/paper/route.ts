import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { PAPER_BACKFILL_DAYS, runPaperDesk } from "@/lib/paper-desk";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

function clampDays(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return PAPER_BACKFILL_DAYS;
  return Math.max(1, Math.min(PAPER_BACKFILL_DAYS, Math.floor(parsed)));
}

/**
 * POST /api/cron/paper?days=90&channels=id1,id2&write=1
 *
 * Replays the paper desk for the requested window. This endpoint is
 * intentionally not scheduled here: the replay is expensive, and its cadence
 * must be an explicit operational decision rather than a guessed cron.
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const params = req.nextUrl.searchParams;
  const days = clampDays(params.get("days"));
  const write = params.get("write") !== "0";
  const channelIds = (params.get("channels") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  const asOf = new Date();
  const paperStart = new Date(asOf.getTime() - days * 86_400_000);
  try {
    const result = await runPaperDesk({
      asOf,
      paperStart,
      write,
      ...(channelIds.length > 0 ? { channelIds } : {}),
      concurrency: 4,
    });
    return NextResponse.json({ ok: true, days, write, ...result });
  } catch (error) {
    console.error("Paper desk replay failed:", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "failed" },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
