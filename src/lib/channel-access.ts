import { prisma } from "@/lib/db";

export async function canAccessChannel(
  userId: string,
  channelId: string,
  isVip: boolean | undefined,
): Promise<boolean> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId, isActive: true },
    select: { category: true, isListed: true },
  });
  if (!channel) return false;
  if (isVip && channel.category === "research") return true;
  if (!channel.isListed) return false;

  const subscription = await prisma.subscription.findUnique({
    where: { userId_channelId: { userId, channelId } },
    select: { id: true, expiresAt: true },
  });
  if (!subscription) return false;
  return !subscription.expiresAt || subscription.expiresAt > new Date();
}
