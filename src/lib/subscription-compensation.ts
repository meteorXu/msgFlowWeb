import { prisma } from "@/lib/db";
import { calculateSubscriptionRefund } from "./subscription-service";

/**
 * 当频道被下架时，为所有活跃订阅用户进行补偿：
 * 1. 终止订阅（设置 expiresAt 为当前时间）
 * 2. 退还剩余天数积分
 * 3. 额外补偿1天订阅费用
 *
 * @param channelId 被下架的频道ID
 * @param adminId 执行下架的管理员ID
 * @param opts.now 覆盖"当前时间"，供测试使用；生产默认取系统时间
 * @returns 补偿的用户数量
 */
export async function compensateChannelUnlisting(
  channelId: string,
  adminId: string,
  opts: { now?: Date } = {},
): Promise<{ affectedUsers: number; totalRefund: number; totalCompensation: number }> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { id: true, name: true, monthlyCost: true, isListed: true },
  });

  if (!channel) {
    throw new Error("Channel not found");
  }

  // 只有从上架→下架才触发补偿（避免重复触发）
  if (!channel.isListed) {
    return { affectedUsers: 0, totalRefund: 0, totalCompensation: 0 };
  }

  const now = opts.now ?? new Date();
  const dailyCost = Math.ceil(channel.monthlyCost / 30); // 每日成本

  // 查找所有活跃订阅
  const activeSubscriptions = await prisma.subscription.findMany({
    where: {
      channelId,
      OR: [
        { expiresAt: null },
        { expiresAt: { gt: now } },
      ],
    },
    include: {
      user: { select: { id: true, email: true } },
    },
  });

  if (activeSubscriptions.length === 0) {
    return { affectedUsers: 0, totalRefund: 0, totalCompensation: 0 };
  }

  let totalRefund = 0;
  let totalCompensation = 0;

  // 批量处理每个用户的补偿
  for (const sub of activeSubscriptions) {
    const refund = calculateSubscriptionRefund({
      expiresAt: sub.expiresAt,
      subscribedAt: sub.subscribedAt,
      monthlyCost: channel.monthlyCost,
      now,
    });

    const compensation = dailyCost; // 额外补偿1天
    const totalAmount = refund.refundAmount + compensation;
    totalRefund += refund.refundAmount;
    totalCompensation += compensation;

    await prisma.$transaction([
      // 终止订阅
      prisma.subscription.update({
        where: { id: sub.id },
        data: { expiresAt: now },
      }),
      // 退还积分 + 补偿
      prisma.user.update({
        where: { id: sub.userId },
        data: { points: { increment: totalAmount } },
      }),
      // 记录补偿历史
      prisma.pointsHistory.create({
        data: {
          userId: sub.userId,
          amount: totalAmount,
          type: "channel_unlisting_compensation",
          remark: `频道「${channel.name}」下架补偿：退还剩余${refund.remainingDays}天订阅费${refund.refundAmount}积分 + 补偿1天费用${compensation}积分 (管理员: ${adminId})`,
        },
      }),
    ]);
  }

  return {
    affectedUsers: activeSubscriptions.length,
    totalRefund,
    totalCompensation,
  };
}
