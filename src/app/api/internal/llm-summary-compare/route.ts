import { NextRequest, NextResponse } from "next/server";
import { requireAnyBearerSecret } from "@/lib/bearer-auth";
import { compareSummaryModels } from "@/lib/llm-compare";
import {
  buildResearchChannelDigestMessages,
  gatherResearchChannelDigestMaterial,
  isResearchChannel,
} from "@/lib/research-channel-digest";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const authError = requireAnyBearerSecret(req, ["ADMIN_INTERNAL_SECRET", "CRON_SECRET", "INGEST_SECRET"]);
  if (authError) return authError;

  const body = await req.json().catch(() => null) as { channelId?: unknown; maxTokens?: unknown } | null;
  const channelId = typeof body?.channelId === "string" ? body.channelId.trim() : "";
  if (!channelId) {
    return NextResponse.json({ error: "channelId is required" }, { status: 400 });
  }
  if (!(await isResearchChannel(channelId))) {
    return NextResponse.json({ error: "not_a_research_channel" }, { status: 404 });
  }

  const material = await gatherResearchChannelDigestMaterial(channelId);
  if (material.msgCount === 0 || !material.material.trim()) {
    return NextResponse.json({
      channelId,
      name: material.name,
      msgCount: material.msgCount,
      error: "no_material",
    }, { status: 404 });
  }

  const maxTokens = typeof body?.maxTokens === "number" && Number.isFinite(body.maxTokens)
    ? Math.max(Math.floor(body.maxTokens), 1)
    : undefined;

  const result = await compareSummaryModels({
    messages: buildResearchChannelDigestMessages(material.name, material.material),
    purpose: "research_channel_digest_compare",
    ...(typeof maxTokens === "number" ? { maxTokens } : {}),
    temperature: 0.35,
    timeoutMs: 60_000,
  });

  return NextResponse.json({
    channelId,
    name: material.name,
    msgCount: material.msgCount,
    materialChars: material.material.length,
    ...result,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
