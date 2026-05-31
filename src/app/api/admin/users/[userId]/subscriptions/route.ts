import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { userId } = await params;

  try {
    const subscriptions = await prisma.subscription.findMany({
      where: { userId },
      include: {
        channel: {
          select: { id: true, name: true, icon: true },
        },
      },
    });

    const formatted = subscriptions.map((sub) => ({
      id: sub.id,
      channelId: sub.channelId,
      channelName: sub.channel.name,
      channelIcon: sub.channel.icon,
      subscribedAt: sub.subscribedAt.toISOString(),
    }));

    return Response.json(formatted);
  } catch (error) {
    console.error("Failed to fetch subscriptions:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}