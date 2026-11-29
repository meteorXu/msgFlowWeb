import { prisma } from "@/lib/db";
import { excludeNewsRelation } from "@/lib/channel-category";
import { channelScopeWhere } from "@/lib/subscription-scope";

/** 窗口里取出来的一条消息（分页取数用）。 */
export interface WindowMessageRow {
  id: string;
  content: string;
  createdAt: Date;
  channel: { id: string; name: string; kolNickname: string | null; icon: string | null };
  imagesList: { ocrText: string | null }[];
}

/**
 * 把窗口里的消息**取全**（按时间正序）。
 *
 * 以前是一条 `take: maxCandidates` —— 取的是**最新**那 N 条，
 * 窗口一大，早盘那一截就被挤掉了：
 * 2026-11-19 审计：盘中窗 3157 条只取到最新 2000 条，
 * 丢了 09:00:40–10:42:45 整段，其中买卖 130 条。
 *
 * 现在用 (createdAt, id) 稳定游标翻页，一直取到窗口取空为止。
 * maxCandidates 只是兜底的天花板。
 */
export async function fetchWindowMessages<T extends { id: string; createdAt: Date } = WindowMessageRow>(
  window: { start: Date; end: Date; channelIds: string[] | null },
  maxCandidates: number,
  select: Record<string, unknown>,
): Promise<T[]> {
  const pageSize = 500;
  const rows: T[] = [];
  let cursor: { createdAt: Date; id: string } | null = null;

  while (rows.length < maxCandidates) {
    const page = (await prisma.message.findMany({
      where: {
        createdAt: { gte: window.start, lte: window.end },
        // 7×24 快讯是纯新闻推送频道，不参与 KOL 口径的统计
        channel: { isActive: true, isListed: true, ...excludeNewsRelation },
        // 用户页面只看自己订阅的频道（管理员不限范围）
        ...channelScopeWhere(window.channelIds),
        // 游标：同一秒内的多条消息按 id 兜住
        ...(cursor
          ? {
              OR: [
                { createdAt: { gt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { gt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: Math.min(pageSize, maxCandidates - rows.length),
      select: select as never,
    })) as unknown as T[];
    if (page.length === 0) break;
    rows.push(...page);
    const last = page[page.length - 1];
    cursor = { createdAt: last.createdAt, id: last.id };
    if (page.length < pageSize) break;
  }

  return rows;
}

/**
 * 内容指纹 —— 用来去掉重复消息。
 *
 * 同一条内容被连着发两次（相邻两秒）不该记两笔：
 * 2026-11-19 审计：「科创ETF也爆量了…」两秒内各一次，多记一条买卖。
 * 归一化：去掉所有空白 + 转小写（只有排版差异的算同一条）。
 */
export function contentFingerprint(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}
