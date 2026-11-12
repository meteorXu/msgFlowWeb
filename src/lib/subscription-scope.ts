import { prisma } from "@/lib/db";

/**
 * 用户可见的频道范围。
 *
 * 频道内容是按订阅售卖的，所以任何「把频道消息统计/汇总给用户看」的地方
 * 都必须先按订阅过滤 —— 盘前计划、盘中交易、盘后复盘里的群内观点都是。
 *
 * 例外：**管理员看到全部频道**。他们要能改判任意一条消息的分类，
 * 只能改自己订阅范围内的消息的话这个功能等于没有。
 */

/** 管理员的判定：应用内管理员由 User.role 标记。 */
export function isAdminUser(user: { role?: string | null } | null | undefined): boolean {
  return user?.role === "admin";
}

/**
 * 用户的可见频道 id。
 *
 * 返回 null 表示「不限制范围」（管理员）。
 */
export async function getVisibleChannelIds(
  userId: string,
  isVip: boolean,
): Promise<string[] | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (isAdminUser(user)) return null;

  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channelId: true },
  });
  const ids = subscriptions.map((row) => row.channelId);

  // VIP 能看智库频道（不需要逐个订阅）
  if (isVip) {
    const research = await prisma.channel.findMany({
      where: { category: "research", isActive: true, isListed: true },
      select: { id: true },
    });
    for (const row of research) ids.push(row.id);
  }

  return Array.from(new Set(ids));
}

/** 把频道 id 数组变成 Prisma 的 where 片段（null = 不限）。 */
export function channelScopeWhere(
  channelIds: string[] | null,
): { channelId?: { in: string[] } } {
  if (!channelIds) return {};
  return { channelId: { in: channelIds } };
}

/**
 * 用户可见的频道名（用来过滤 LLM 汇总里的频道级要点）。
 *
 * 返回 null 表示不限范围（管理员）。
 */
export async function getVisibleChannelNames(
  userId: string,
  isVip: boolean,
): Promise<Set<string> | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true },
  });
  if (isAdminUser(user)) return null;

  const rows = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channel: { select: { name: true } } },
  });
  const names = new Set(rows.map((row) => row.channel.name));

  if (isVip) {
    const research = await prisma.channel.findMany({
      where: { category: "research", isActive: true, isListed: true },
      select: { name: true },
    });
    for (const row of research) names.add(row.name);
  }
  return names;
}
