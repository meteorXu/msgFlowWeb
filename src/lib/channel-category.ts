/**
 * 频道分类常量与过滤helper。
 *
 * category 取值:
 *   null       → 普通 KOL 频道(默认)
 *   "research" → 智库频道(一手卖方研报 / 事实验证链,VIP)
 *   "news"     → 7×24 纯新闻推送频道(独立入口,不参与 KOL 统计口径)
 *
 * ⚠️ Prisma 陷阱:对 nullable 字段用 `{ category: { not: "news" } }`
 *    会生成 `NOT (category = 'news')`,对 category IS NULL 的行结果为 NULL,
 *    这些行会被**误过滤掉**。所以统一用 `OR: [{category: null}, {category: {not: X}}]`
 *    的写法(与 channel-list-service.ts 既有做法一致)。
 *    原生 SQL 里则用 `category IS DISTINCT FROM 'news'`。
 */

import type { Prisma } from "@prisma/client";

export const NEWS_CATEGORY = "news";
export const RESEARCH_CATEGORY = "research";

/**
 * 排除新闻频道(保留 research)的 where 片段。
 * 用于 Message 等带 channel 关系字段的查询,或 Channel 自身查询。
 */
export const excludeNewsWhere: Prisma.ChannelWhereInput = {
  OR: [{ category: null }, { category: { not: NEWS_CATEGORY } }],
};

/**
 * 排除新闻频道(保留 research)的「关联频道」过滤。
 * 直接展开进 relation 对象:`channel: { isActive: true, ...excludeNewsRelation }`
 */
export const excludeNewsRelation: Prisma.ChannelWhereInput = {
  OR: [{ category: null }, { category: { not: NEWS_CATEGORY } }],
};

/**
 * 同时排除 research 与 news 的「关联频道」过滤。
 * 用于「普通 KOL 统计口径」(如大V观点对比)——这两类特殊频道都不参与。
 */
export const regularChannelRelation: Prisma.ChannelWhereInput = {
  AND: [
    { OR: [{ category: null }, { category: { not: RESEARCH_CATEGORY } }] },
    { OR: [{ category: null }, { category: { not: NEWS_CATEGORY } }] },
  ],
};

/** 原生 SQL 片段:排除新闻频道 */
export const SQL_EXCLUDE_NEWS = `category IS DISTINCT FROM '${NEWS_CATEGORY}'`;
