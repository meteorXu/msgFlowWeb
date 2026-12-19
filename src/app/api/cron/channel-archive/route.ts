import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { logError } from "@/lib/server-log";
import {
  archiveIntradaySession,
  archivePlanSession,
  listArchivedDates,
  correctStaleArchiveDigests,
} from "@/lib/channel-archive";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * GET/POST /api/cron/channel-archive?kind=plan|intraday|all[&date=YYYY-MM-DD]
 * GET/POST /api/cron/channel-archive?correct=1[&days=30]
 *
 * `date` backfills one finished intraday session (a session whose archive row
 * was written empty or lost). It only applies to kind=intraday and only for a
 * trading day that already ended; the scheduled path keeps archiving the last
 * closed session.
 *
 * `correct=1` is the nightly pass: recompute the signal payload of every
 * archived session in the window and rewrite the archive row whose payload no
 * longer matches the live ledger (a human override changed the confirmed set
 * after the snapshot was taken). The digest is NOT regenerated inline; a
 * changed session is flagged in SystemSettings for the nightly digest job.
 */

async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const kind = req.nextUrl.searchParams.get("kind") ?? "all";
  const requestedDate = req.nextUrl.searchParams.get("date");

  try {
    if (requestedDate && kind !== "intraday") {
      return NextResponse.json(
        { ok: false, error: "date backfill only supports kind=intraday" },
        { status: 400 },
      );
    }
    if (req.nextUrl.searchParams.get("correct") === "1") {
      const days = Number(req.nextUrl.searchParams.get("days"));
      const result = await correctStaleArchiveDigests({
        days: Number.isFinite(days) ? days : 30,
      });
      return NextResponse.json({ ok: true, correct: true, ...result });
    }

    const plan = kind === "intraday" ? null : await archivePlanSession();
    const intraday = kind === "plan"
      ? null
      : await archiveIntradaySession(new Date(), requestedDate);
    return NextResponse.json({
      ok: true,
      kind,
      requestedDate,
      planDate: plan?.tradingDate ?? null,
      planCount: plan?.count ?? null,
      intradayDate: intraday?.tradingDate ?? null,
      intradayCount: intraday?.count ?? null,
      archivedDates: (await listArchivedDates(10)).length,
      finishedAt: new Date().toISOString(),
    });
  } catch (error) {
    // A swallowed error leaves only a bare 500 in the response, and the cron
    // log carries no timestamp, so the failure window cannot be reconstructed.
    logError("channel_archive", "archive_failed", error, { kind, requestedDate });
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
