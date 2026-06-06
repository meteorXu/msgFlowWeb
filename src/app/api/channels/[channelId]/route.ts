import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> }
) {
  try {
    const { channelId } = await params;

    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
      select: {
        id: true,
        name: true,
        description: true,
        icon: true,
        isActive: true,
        isListed: true,
        monthlyCost: true,
        weight: true,
        category: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!channel) {
      return new Response("Channel not found", { status: 404 });
    }
    if (!channel.isListed) {
      const session = await auth();
      const canViewResearch =
        session?.user?.isVip === true && channel.category === "research";
      if (!canViewResearch) {
        return new Response("Channel not found", { status: 404 });
      }
    }

    return Response.json(channel);
  } catch (error) {
    console.error("Failed to fetch channel:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}
