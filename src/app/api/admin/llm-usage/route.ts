import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import fs from "fs";
import path from "path";

function getTodayLLMCountFile() {
  const today = new Date().toISOString().split("T")[0];
  return path.join(process.cwd(), "sync-worker", "logs", `llm_call_count_${today}.txt`);
}

function getFileBasedLLMCount(): number {
  const fpath = getTodayLLMCountFile();
  try {
    if (fs.existsSync(fpath)) {
      const content = fs.readFileSync(fpath, "utf-8").trim();
      return parseInt(content, 10) || 0;
    }
  } catch {}
  return 0;
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    // Get overall LLM usage stats from database
    const overall = await prisma.lLMUsage.aggregate({
      _count: { id: true },
      _sum: { inputTokens: true, outputTokens: true, cost: true },
    });

    // Get usage by channel
    const byChannel = await prisma.lLMUsage.groupBy({
      by: ["channelId", "model"],
      _count: { id: true },
      _sum: { inputTokens: true, outputTokens: true, cost: true },
    });

    // Get channel names for the results
    const channelIds = [...new Set(byChannel.map((b) => b.channelId).filter((id): id is string => id !== null))];
    const channels = await prisma.channel.findMany({
      where: { id: { in: channelIds } },
      select: { id: true, name: true },
    });
    const channelMap = Object.fromEntries(channels.map((c) => [c.id, c.name]));

    // Format the response
    const byChannelFormatted = byChannel.map((b) => ({
      channelId: b.channelId,
      channelName: channelMap[b.channelId as string] || "未知频道",
      model: b.model,
      callCount: b._count.id,
      inputTokens: b._sum.inputTokens || 0,
      outputTokens: b._sum.outputTokens || 0,
      cost: b._sum.cost || 0,
    }));

    // Group by channel (combine all models)
    const byChannelGrouped: Record<string, {
      channelId: string | null;
      channelName: string;
      callCount: number;
      inputTokens: number;
      outputTokens: number;
      cost: number;
      models: string[];
    }> = {};

    for (const b of byChannelFormatted) {
      const key = b.channelId || "none";
      if (!byChannelGrouped[key]) {
        byChannelGrouped[key] = {
          channelId: b.channelId,
          channelName: b.channelName,
          callCount: 0,
          inputTokens: 0,
          outputTokens: 0,
          cost: 0,
          models: [],
        };
      }
      byChannelGrouped[key].callCount += b.callCount;
      byChannelGrouped[key].inputTokens += b.inputTokens;
      byChannelGrouped[key].outputTokens += b.outputTokens;
      byChannelGrouped[key].cost += b.cost;
      if (!byChannelGrouped[key].models.includes(b.model)) {
        byChannelGrouped[key].models.push(b.model);
      }
    }

    // Also get file-based count (from OCR worker)
    const fileCallCount = getFileBasedLLMCount();

    return Response.json({
      overall: {
        callCount: overall._count.id || 0,
        inputTokens: overall._sum.inputTokens || 0,
        outputTokens: overall._sum.outputTokens || 0,
        cost: overall._sum.cost || 0,
        fileCallCount,
      },
      byChannel: Object.values(byChannelGrouped),
    });
  } catch (error) {
    console.error("Failed to fetch LLM usage:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}