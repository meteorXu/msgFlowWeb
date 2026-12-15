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
 * 返回 null 表示「不限制范围」—— 只在内部跑（后台汇总）时才会这样。
 * 用户页面一律按订阅过滤，管理员也一样：
 * 管理员的优势是能改判分类，不是能看到别人买的频道。
 */
/**
 * The visible channel scope of one user, resolved with a single query.
 *
 * The ids and the names came from two separate functions that each ran the
 * same subscription query, so every page that needed both paid for the query
 * twice, and every poll of the intraday API paid for it once more inside
 * `getIntradaySignals`. One query returns both.
 */
export interface VisibleChannelScope {
  channelIds: string[];
  channelNames: Set<string>;
}

export async function getVisibleChannelScope(
  userId: string,
  isVip: boolean,
): Promise<VisibleChannelScope> {
  const subscriptions = await prisma.subscription.findMany({
    where: {
      userId,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      channel: { isActive: true, isListed: true },
    },
    select: { channelId: true, channel: { select: { name: true } } },
  });
  const channelIds = subscriptions.map((row) => row.channelId);
  const channelNames = new Set(subscriptions.map((row) => row.channel.name));

  // VIP 能看智库频道（不需要逐个订阅）
  if (isVip) {
    const research = await prisma.channel.findMany({
      where: { category: "research", isActive: true, isListed: true },
      select: { id: true, name: true },
    });
    for (const row of research) {
      channelIds.push(row.id);
      channelNames.add(row.name);
    }
  }

  return { channelIds: Array.from(new Set(channelIds)), channelNames };
}

export async function getVisibleChannelIds(
  userId: string,
  isVip: boolean,
): Promise<string[] | null> {
  const scope = await getVisibleChannelScope(userId, isVip);
  return scope.channelIds;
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
 * 返回 null 表示不限范围 —— 只在内部跑（后台汇总）时才会这样。
 */
export async function getVisibleChannelNames(
  userId: string,
  isVip: boolean,
): Promise<Set<string> | null> {
  const scope = await getVisibleChannelScope(userId, isVip);
  return scope.channelNames;
}
