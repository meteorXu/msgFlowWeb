import { NextRequest } from "next/server";
import { verifyAdminToken } from "@/lib/admin-auth";
import { prisma } from "@/lib/db";
import { requireBearerSecret } from "@/lib/bearer-auth";

// This endpoint is called by the Python sync worker to record sync progress
export async function POST(req: NextRequest) {
  const authError = requireBearerSecret(req, "SYNC_WORKER_SECRET");
  if (authError) return authError;

  try {
    const { channelId, status, messageCount, errorMessage } = await req.json();

    if (!channelId || !status) {
      return new Response("Invalid request", { status: 400 });
    }

    if (status === "running") {
      // Create a new running log entry
      const log = await prisma.syncLog.create({
        data: {
          channelId,
          status: "running",
          startedAt: new Date(),
        },
      });
      return Response.json({ id: log.id, status: "running" });
    }

    if (status === "success" || status === "error") {
      // Update the most recent running log for this channel
      const runningLog = await prisma.syncLog.findFirst({
        where: { channelId, status: "running" },
        orderBy: { startedAt: "desc" },
      });

      if (runningLog) {
        await prisma.syncLog.update({
          where: { id: runningLog.id },
          data: {
            status,
            messageCount: messageCount || 0,
            errorMessage: errorMessage || null,
            finishedAt: new Date(),
          },
        });
      } else {
        // No running log found - create a completed log directly
        // (prevents ghost running logs from parallel workers)
        await prisma.syncLog.create({
          data: {
            channelId,
            status,
            messageCount: messageCount || 0,
            errorMessage: errorMessage || null,
            startedAt: new Date(Date.now() - 5000),
            finishedAt: new Date(),
          },
        });
      }

      return Response.json({ success: true });
    }

    return new Response("Invalid status", { status: 400 });
  } catch (error) {
    console.error("Failed to update sync log:", error);
    return new Response("Failed to update", { status: 500 });
  }
}

// Admin auth wrapper for getting logs
export async function GET(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get("channelId");
  const status = searchParams.get("status");

  try {
    const where: Record<string, unknown> = {};
    if (channelId) where.channelId = channelId;
    if (status) where.status = status;

    const logs = await prisma.syncLog.findMany({
      where,
      include: { channel: { select: { id: true, name: true, icon: true } } },
      orderBy: { startedAt: "desc" },
      take: 50,
    });

    return Response.json(logs);
  } catch (error) {
    console.error("Failed to fetch sync logs:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}
