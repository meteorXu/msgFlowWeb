import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> }
) {
  try {
    const { channelId } = await params;

    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
    });

    if (!channel) {
      return new Response("Channel not found", { status: 404 });
    }

    return Response.json(channel);
  } catch (error) {
    console.error("Failed to fetch channel:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}