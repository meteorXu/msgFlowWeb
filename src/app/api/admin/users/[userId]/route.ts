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
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        points: true,
        inviteCode: true,
        createdAt: true,
        isActive: true,
        subscriptions: {
          select: { channelId: true },
        },
      },
    });

    if (!user) {
      return new Response("User not found", { status: 404 });
    }

    const invitedCount = await prisma.user.count({
      where: { invitedBy: userId },
    });

    const allChannels = await prisma.channel.findMany({
      select: { id: true, name: true, icon: true },
      orderBy: { name: "asc" },
    });

    const subscribedChannelIds = new Set(user.subscriptions.map((s) => s.channelId));

    const channelsWithStatus = allChannels.map((ch) => ({
      channelId: ch.id,
      channelName: ch.name,
      channelIcon: ch.icon,
      subscribed: subscribedChannelIds.has(ch.id),
    }));

    return Response.json({
      id: user.id,
      email: user.email,
      points: user.points,
      inviteCode: user.inviteCode,
      createdAt: user.createdAt.toISOString(),
      isActive: user.isActive,
      invitedCount,
      channels: channelsWithStatus,
    });
  } catch (error) {
    console.error("Failed to fetch user detail:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}

export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { userId } = await params;
  const body = await req.json();
  const { points, channelToggles, isActive } = body;

  try {
    if (typeof points === "number") {
      await prisma.user.update({
        where: { id: userId },
        data: { points },
      });
    }

    if (typeof isActive === "boolean") {
      await prisma.user.update({
        where: { id: userId },
        data: { isActive },
      });
    }

    if (Array.isArray(channelToggles)) {
      for (const toggle of channelToggles) {
        const { channelId, subscribed } = toggle;
        if (subscribed) {
          await prisma.subscription.upsert({
            where: { userId_channelId: { userId, channelId } },
            update: {},
            create: { userId, channelId },
          });
        } else {
          await prisma.subscription.deleteMany({
            where: { userId, channelId },
          });
          // Drop the star too, mirroring the user-facing unsubscribe path.
          await prisma.channelStar.deleteMany({
            where: { userId, channelId },
          });
        }
      }
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to update user:", error);
    return new Response("Failed to update", { status: 500 });
  }
}