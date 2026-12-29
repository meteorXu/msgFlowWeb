import { NextRequest, NextResponse } from "next/server";
import { resolveAdminRequestActor } from "@/lib/admin-request-auth";
import { backfillPaperSignalCandidates } from "@/lib/paper-signal-candidates-backfill";

export const dynamic = "force-dynamic";

/**
 * 按日期范围回填规则买卖候选（#130）。
 *
 * 只读既有数据、只写 PaperSignalCandidate，幂等可重复执行。
 * POST { from, to, channelId?, ruleVersion?, dryRun? }
 */
export async function POST(req: NextRequest) {
  const actor = await resolveAdminRequestActor();
  if (!actor) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let payload: {
    from?: unknown;
    to?: unknown;
    channelId?: unknown;
    ruleVersion?: unknown;
    dryRun?: unknown;
  };
  try {
    payload = await req.json();
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const from = typeof payload.from === "string" ? payload.from.trim() : "";
  const to = typeof payload.to === "string" ? payload.to.trim() : "";
  if (!from || !to) {
    return NextResponse.json({ error: "from/to required (YYYY-MM-DD)" }, { status: 400 });
  }
  const channelId = typeof payload.channelId === "string" ? payload.channelId.trim() : "";
  const ruleVersion = typeof payload.ruleVersion === "string" ? payload.ruleVersion.trim() : "";

  try {
    const result = await backfillPaperSignalCandidates({
      from,
      to,
      ...(channelId ? { channelIds: [channelId] } : {}),
      ...(ruleVersion ? { ruleVersion } : {}),
      dryRun: payload.dryRun === true,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "failed" },
      { status: 400 },
    );
  }
}