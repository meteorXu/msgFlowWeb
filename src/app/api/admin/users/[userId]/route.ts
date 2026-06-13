import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { addOneYear, RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";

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
        name: true,
        points: true,
        inviteCode: true,
        createdAt: true,
        isActive: true,
        isVip: true,
        vipExpiresAt: true,
        vipGrantedAt: true,
        subscriptions: {
          select: { channelId: true },
        },
        _count: {
          select: { subscriptions: true },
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
      where: { isListed: true },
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
      name: user.name,
      points: user.points,
      inviteCode: user.inviteCode,
      createdAt: user.createdAt.toISOString(),
      isActive: user.isActive,
      isVip: user.isVip,
      vipExpiresAt: user.vipExpiresAt?.toISOString() ?? null,
      vipGrantedAt: user.vipGrantedAt?.toISOString() ?? null,
      invitedCount,
      subscribedCount: user._count.subscriptions,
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
  const { points, channelToggles, isActive, isVip, vipExpiresAt } = body;

  try {
    if (typeof points === "number") {
      await prisma.$transaction(async (tx) => {
        const before = await tx.user.findUnique({
          where: { id: userId },
          select: { points: true },
        });
        if (!before) throw new Error("USER_NOT_FOUND");

        await tx.user.update({
          where: { id: userId },
          data: { points },
        });
        const diff = points - before.points;
        if (diff !== 0) {
          await tx.pointsHistory.create({
            data: {
              userId,
              amount: diff,
              type: "admin_adjustment",
              remark: `Admin ${adminId} adjusted points from ${before.points} to ${points}`,
            },
          });
        }
      });
    }

    if (typeof isActive === "boolean") {
      await prisma.user.update({
        where: { id: userId },
        data: { isActive },
      });
    }

    // VIP 通行开关。
    // 开启 → 写 isVip=true + vipGrantedAt=now()(若首次)
    // 关闭 → 写 isVip=false,保留 vipGrantedAt 作审计(不删)
    // vipExpiresAt 允许 null(永久) 或 ISO 字符串(到期自动失效)
    if (typeof isVip === "boolean") {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.user.findUnique({
          where: { id: userId },
          select: { points: true, isVip: true, vipGrantedAt: true },
        });
        if (!existing) throw new Error("USER_NOT_FOUND");

        const now = new Date();
        const updateData: { isVip: boolean; vipExpiresAt?: Date | null; vipGrantedAt?: Date } = {
          isVip,
        };

        if (isVip) {
          updateData.vipExpiresAt = vipExpiresAt ? new Date(vipExpiresAt) : addOneYear(now);
          if (!existing.vipGrantedAt) {
            updateData.vipGrantedAt = now;
          }

          if (!existing.isVip) {
            if (existing.points < RESEARCH_VIP_ANNUAL_COST) {
              throw new Error("INSUFFICIENT_POINTS_FOR_RESEARCH_VIP");
            }
            await tx.user.update({
              where: { id: userId },
              data: { points: { decrement: RESEARCH_VIP_ANNUAL_COST } },
            });
            await tx.pointsHistory.create({
              data: {
                userId,
                amount: -RESEARCH_VIP_ANNUAL_COST,
                type: "research_vip_annual_cost",
                remark: `Admin ${adminId} opened Research VIP for 1 year`,
              },
            });
          }
        }

        await tx.user.update({
          where: { id: userId },
          data: updateData,
        });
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
    if (error instanceof Error && error.message === "USER_NOT_FOUND") {
      return new Response("User not found", { status: 404 });
    }
    if (error instanceof Error && error.message === "INSUFFICIENT_POINTS_FOR_RESEARCH_VIP") {
      return new Response("Insufficient points for Research VIP", { status: 400 });
    }
    console.error("Failed to update user:", error);
    return new Response("Failed to update", { status: 500 });
  }
}
