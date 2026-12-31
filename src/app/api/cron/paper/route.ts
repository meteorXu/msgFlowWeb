import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { PAPER_BACKFILL_DAYS, runPaperDesk } from "@/lib/paper-desk";
import {
  drainPaperRebuildJobs,
  enqueueAllPaperRebuilds,
  paperReplayStart,
} from "@/lib/paper-rebuild-jobs";
import { drainSignalClassificationTasks } from "@/lib/signal-ledger-catchup";
import { SIGNAL_RULE_VERSION } from "@/lib/trading-signal";

export const dynamic = "force-dynamic";
export const maxDuration = 1800;

function clampDays(raw: string | null): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return PAPER_BACKFILL_DAYS;
  return Math.max(1, Math.min(PAPER_BACKFILL_DAYS, Math.floor(parsed)));
}

/**
 * POST /api/cron/paper?drain=1&limit=10&classifyLimit=200
 * POST /api/cron/paper?enqueueAll=1
 * POST /api/cron/paper?days=90&channels=id1,id2&write=1
 *
 * `drain=1` first consumes incremental classification tasks, then derived paper
 * rebuild jobs. Keeping that order in one cron prevents the paper ledger from
 * replaying before the new classification decisions are durable.
 * `enqueueAll=1` queues every classified KOL channel for a full
 * classification plus replay without draining in the same request.
 * `enqueueAll=1&onlyMissing=1` skips channels that already have a completed
 * current-rule classification run, which fills a partial backfill without
 * replaying every completed trading channel.
 * `enqueueAll=1&classify=0` replays the ledger as it is, without
 * classifying the messages again. The legacy rolling-window replay remains
 * available for explicit diagnostics.
 */
async function handle(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, [
    "ADMIN_INTERNAL_SECRET",
    "CRON_SECRET",
    "INGEST_SECRET",
  ]);
  if (authError) return authError;

  const params = req.nextUrl.searchParams;
  if (params.get("enqueueAll") === "1") {
    try {
      // `classify=0` replays the ledger without re-classifying it. A change
      // in the fill rules (a limit is a price now) needs the paper state to
      // be derived again, but the messages did not change - classifying them
      // again would cost half an hour of CPU for the same answer.
      const onlyMissing = params.get("onlyMissing") === "1";
      const result = await enqueueAllPaperRebuilds(undefined, {
        reason: `all-channel-backfill:${SIGNAL_RULE_VERSION}:90d`,
        needsClassification: params.get("classify") !== "0",
        onlyMissingClassification: onlyMissing,
      });
      return NextResponse.json({
        ok: true,
        enqueueAll: true,
        onlyMissing,
        ruleVersion: SIGNAL_RULE_VERSION,
        ...result,
      });
    } catch (error) {
      console.error("Paper rebuild all-channel enqueue failed:", error);
      return NextResponse.json(
        { ok: false, error: error instanceof Error ? error.message : "failed" },
        { status: 500 },
      );
    }
  }

  if (params.get("drain") === "1") {
    const requestedLimit = Number(params.get("limit"));
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(50, Math.floor(requestedLimit)))
      : 10;
    const requestedClassifyLimit = Number(params.get("classifyLimit"));
    const classifyLimit = Number.isFinite(requestedClassifyLimit)
      ? Math.max(1, Math.min(1000, Math.floor(requestedClassifyLimit)))
      : 200;
    try {
      const classification = await drainSignalClassificationTasks({ limit: classifyLimit });
      const paper = await drainPaperRebuildJobs({ limit });
      // Preserve the old top-level paper response fields while exposing the
      // classification drain separately for observability.
      return NextResponse.json({
        ok: true,
        drain: true,
        limit,
        classifyLimit,
        ...paper,
        classification,
        paper,
      });
    } catch (error) {
      console.error("Signal classification/paper drain failed:", error);
      return NextResponse.json(
        { ok: false, error: error instanceof Error ? error.message : "failed" },
        { status: 500 },
      );
    }
  }

  const days = clampDays(params.get("days"));
  const write = params.get("write") !== "0";
  const channelIds = (params.get("channels") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);

  const asOf = new Date();
  // max(asOf - days, PAPER_REBUILD_FLOOR_ISO): the legacy rolling window must
  // not reach past the operator's fixed lower boundary.
  const paperStart = paperReplayStart(asOf, days);
  try {
    const result = await runPaperDesk({
      asOf,
      paperStart,
      write,
      ...(channelIds.length > 0 ? { channelIds } : {}),
      concurrency: 4,
    });
    return NextResponse.json({
      ok: true,
      days,
      write,
      paperStart: paperStart.toISOString(),
      ...result,
    });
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
