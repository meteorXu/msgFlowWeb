import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";
import { isAudioUrl } from "@/lib/message-artifacts";
import { logInfo, requestId } from "@/lib/server-log";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  const reqId = requestId("audio_pending");
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit") ?? 10)));
  const rows = await prisma.messageLink.findMany({
    where: {
      OR: [
        { url: { contains: ".mp3", mode: "insensitive" } },
        { url: { contains: ".m4a", mode: "insensitive" } },
        { url: { contains: ".wav", mode: "insensitive" } },
        { url: { contains: ".webm", mode: "insensitive" } },
        { url: { contains: ".aac", mode: "insensitive" } },
        { url: { contains: ".flac", mode: "insensitive" } },
        { url: { contains: ".ogg", mode: "insensitive" } },
      ],
      NOT: {
        artifacts: {
          some: {
            kind: "audio_transcript",
            status: "success",
          },
        },
      },
    },
    select: {
      id: true,
      messageId: true,
      url: true,
      urlType: true,
      fetchStatus: true,
      createdAt: true,
      message: {
        select: {
          feishuMsgId: true,
          createdAt: true,
          channel: { select: { name: true } },
        },
      },
      artifacts: {
        where: { kind: { in: ["audio_transcript", "audio_summary"] } },
        select: { kind: true, status: true, errorMessage: true, updatedAt: true },
        orderBy: { updatedAt: "desc" },
      },
    },
    orderBy: { createdAt: "desc" },
    take: limit * 2,
  });

  const items = rows
    .filter((row) => isAudioUrl(row.url))
    .slice(0, limit)
    .map((row) => ({
      linkId: row.id,
      messageId: row.messageId,
      url: row.url,
      urlType: row.urlType,
      fetchStatus: row.fetchStatus,
      feishuMsgId: row.message.feishuMsgId,
      channelName: row.message.channel.name,
      messageCreatedAt: row.message.createdAt.toISOString(),
      linkCreatedAt: row.createdAt.toISOString(),
      artifacts: row.artifacts,
    }));

  logInfo("audio_artifacts_api", "pending_listed", {
    reqId,
    requestedLimit: limit,
    returned: items.length,
  });

  return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
}
