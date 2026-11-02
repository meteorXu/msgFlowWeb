import { addOneYear, RESEARCH_VIP_ANNUAL_COST } from "@/lib/subscription-display";
import { addMonths } from "date-fns";
import { prisma } from "@/lib/db";
import { excludeNewsWhere } from "@/lib/channel-category";

export type AdminUserErrorCode =
  | "USER_NOT_FOUND"
  | "INSUFFICIENT_POINTS_FOR_RESEARCH_VIP";

export class AdminUserServiceError extends Error {
  constructor(
    public readonly code: AdminUserErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AdminUserServiceError";
  }
}

export interface AdminChannelToggle {
  channelId: string;
  subscribed: boolean;
}

export interface AdminUserUpdateInput {
  adminId: string;
  userId: string;
  points?: unknown;
  channelToggles?: unknown;
  isActive?: unknown;
  isVip?: unknown;
  vipExpiresAt?: unknown;
}

export function normalizeAdminChannelToggles(value: unknown): AdminChannelToggle[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (
      item &&
      typeof item === "object" &&
      "channelId" in item &&
      "subscribed" in item &&
      typeof item.channelId === "string" &&
      typeof item.subscribed === "boolean"
    ) {
      return [{ channelId: item.channelId, subscribed: item.subscribed }];
    }
    return [];
  });
}

export function vipExpiryFromAdminInput(value: unknown, now: Date): Date {
  if (typeof value === "string" && value.trim()) {
    return new Date(value);
  }
  return addOneYear(now);
}

export async function getAdminUserDetail(userId: string) {
  const [user, invitedCount, allChannels] = await Promise.all([
    prisma.user.findUnique({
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
    }),
    prisma.user.count({ where: { invitedBy: userId } }),
    prisma.channel.findMany({
      where: { isListed: true, ...excludeNewsWhere },
      select: { id: true, name: true, icon: true },
      orderBy: { name: "asc" },
    }),
  ]);

  if (!user) {
    throw new AdminUserServiceError("USER_NOT_FOUND", "User not found");
  }

  const subscribedChannelIds = new Set(user.subscriptions.map((s) => s.channelId));

  return {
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
    channels: allChannels.map((ch) => ({
      channelId: ch.id,
      channelName: ch.name,
      channelIcon: ch.icon,
      subscribed: subscribedChannelIds.has(ch.id),
    })),
  };
}

export async function updateAdminUser(input: AdminUserUpdateInput): Promise<{ success: true }> {
  const channelToggles = normalizeAdminChannelToggles(input.channelToggles);

  if (
    typeof input.points !== "number" &&
    typeof input.isActive !== "boolean" &&
    typeof input.isVip !== "boolean" &&
    channelToggles.length === 0
  ) {
    return { success: true };
  }

  await prisma.$transaction(async (tx) => {
    if (typeof input.points === "number") {
      const before = await tx.user.findUnique({
        where: { id: input.userId },
        select: { points: true },
      });
      if (!before) {
        throw new AdminUserServiceError("USER_NOT_FOUND", "User not found");
      }

      await tx.user.update({
        where: { id: input.userId },
        data: { points: input.points },
      });

      const diff = input.points - before.points;
      if (diff !== 0) {
        await tx.pointsHistory.create({
          data: {
            userId: input.userId,
            amount: diff,
            type: "admin_adjustment",
            remark: `Admin ${input.adminId} adjusted points from ${before.points} to ${input.points}`,
          },
        });
      }
    }

    if (typeof input.isActive === "boolean") {
      await tx.user.update({
        where: { id: input.userId },
        data: { isActive: input.isActive },
      });
    }

    if (typeof input.isVip === "boolean") {
      const existing = await tx.user.findUnique({
        where: { id: input.userId },
        select: { points: true, isVip: true, vipGrantedAt: true },
      });
      if (!existing) {
        throw new AdminUserServiceError("USER_NOT_FOUND", "User not found");
      }

      const now = new Date();
      const updateData: { isVip: boolean; vipExpiresAt?: Date | null; vipGrantedAt?: Date } = {
        isVip: input.isVip,
      };

      if (input.isVip) {
        updateData.vipExpiresAt = vipExpiryFromAdminInput(input.vipExpiresAt, now);
        if (!existing.vipGrantedAt) {
          updateData.vipGrantedAt = now;
        }

        if (!existing.isVip) {
          if (existing.points < RESEARCH_VIP_ANNUAL_COST) {
            throw new AdminUserServiceError(
              "INSUFFICIENT_POINTS_FOR_RESEARCH_VIP",
              "Insufficient points for Research VIP",
            );
          }
          await tx.user.update({
            where: { id: input.userId },
            data: { points: { decrement: RESEARCH_VIP_ANNUAL_COST } },
          });
          await tx.pointsHistory.create({
            data: {
              userId: input.userId,
              amount: -RESEARCH_VIP_ANNUAL_COST,
              type: "research_vip_annual_cost",
              remark: `Admin ${input.adminId} opened Research VIP for 1 year`,
            },
          });
        }
      }

      await tx.user.update({
        where: { id: input.userId },
        data: updateData,
      });
    }

    for (const toggle of channelToggles) {
      if (toggle.subscribed) {
        // update 分支必须真正重新激活：已存在但 expiresAt 已过期的订阅，
        // 若 update 留空则用户依然拿不到访问权（admin 界面却显示成功）。
        await tx.subscription.upsert({
          where: { userId_channelId: { userId: input.userId, channelId: toggle.channelId } },
          update: {
            subscribedAt: new Date(),
            expiresAt: addMonths(new Date(), 1),
            lastReadAt: null,
          },
          create: {
            userId: input.userId,
            channelId: toggle.channelId,
            subscribedAt: new Date(),
            expiresAt: addMonths(new Date(), 1),
          },
        });
      } else {
        await tx.subscription.deleteMany({
          where: { userId: input.userId, channelId: toggle.channelId },
        });
        await tx.channelStar.deleteMany({
          where: { userId: input.userId, channelId: toggle.channelId },
        });
      }
    }
  });

  return { success: true };
}
