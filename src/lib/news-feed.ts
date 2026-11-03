import { prisma } from "@/lib/db";
import { NEWS_CATEGORY } from "@/lib/channel-category";
import { appendUniqueOcrText } from "@/lib/text-normalize";

/**
 * 7×24 新闻流。
 * 数据源 = 所有打了「新闻」标签(category='news')的频道,
 * 与 KOL 统计口径完全隔离(见 lib/channel-category.ts)。
 */

export interface NewsItem {
  id: string;
  channelId: string;
  channelName: string;
  createdAt: string;
  /** 抓取到的标题(从【】或 #…# 里抽) */
  title: string | null;
  /** 正文(已去掉标题与话题标记) */
  body: string;
  /** 原文里的频道/来源标注,如「财联社」「每经」 */
  source: string | null;
  hasImage: boolean;
  /** 正文是否因为过长而被截断(前端据此显示「展开」) */
  bodyTruncated: boolean;
}

export interface NewsFeedResult {
  items: NewsItem[];
  /** 下一页游标 */
  nextCursor: string | null;
  /** 是否还有更多 */
  hasMore: boolean;
}

const RE_TITLE_BRACKET = /^【([^】]{4,80})】/;
const RE_TITLE_HASH = /^#([^#\n]{4,80})#/;
const RE_HASH_SEG = /#([^#\s]{2,30})#/g;
const RE_SOURCE = /(财联社|每经|每日经济新闻|证券时报|第一财经|智通财经|上证报|澎湃|新华|界面新闻|格隆汇|华尔街见闻|央视|财新)/;

/**
 * 飞书图片占位符:整行只有「图片」,或「【来源】：图片」。
 * 这一页不展示图片(也不下载),所以占位符文本必须去掉,不能露出"图片"两个字。
 */
const RE_IMAGE_PLACEHOLDER = /(^|\n)[ \t]*(?:【[^】]{0,12}】[ \t]*[:：]?[ \t]*)?图片[ \t]*(?=\n|$)/g;

/** 正文保留的最大长度(超出部分由前端展开查看) */
const BODY_MAX_CHARS = 4000;

function parseNewsContent(raw: string): { title: string | null; body: string; source: string | null } {
  const text = (raw || "").replace(/\r/g, "").trim();
  if (!text) return { title: null, body: "", source: null };

  let title: string | null = null;
  let body = text;

  const bracket = text.match(RE_TITLE_BRACKET);
  if (bracket) {
    title = bracket[1].trim();
    body = text.slice(bracket[0].length).trim();
  } else {
    const hash = text.match(RE_TITLE_HASH);
    if (hash) {
      title = hash[1].trim();
      body = text.slice(hash[0].length).trim();
    }
  }

  // 正文里剩下的 #话题# 去掉,避免噪声
  body = body.replace(RE_HASH_SEG, " ");
  // 图片占位符整行去掉(这一页不展示图片)
  body = body.replace(RE_IMAGE_PLACEHOLDER, "\n");
  body = body.replace(/\s+/g, " ").trim();

  const src = text.match(RE_SOURCE);
  const source = src ? src[1] : null;

  return { title, body, source };
}

export async function loadNewsFeed(opts: {
  limit?: number;
  before?: string | null;
} = {}): Promise<NewsFeedResult> {
  const limit = Math.min(50, Math.max(5, opts.limit ?? 30));
  const before = opts.before ? new Date(opts.before) : null;
  if (before && Number.isNaN(before.getTime())) {
    throw new Error("invalid_cursor");
  }

  const rows = await prisma.message.findMany({
    where: {
      channel: { category: NEWS_CATEGORY, isActive: true },
      ...(before ? { createdAt: { lt: before } } : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit + 1,
    select: {
      id: true,
      channelId: true,
      createdAt: true,
      content: true,
      images: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const items: NewsItem[] = page.map((row) => {
    const withOcr = appendUniqueOcrText(row.content, row.imagesList.map((i) => i.ocrText).filter(Boolean));
    const parsed = parseNewsContent(withOcr);
    return {
      id: row.id,
      channelId: row.channelId,
      channelName: row.channel.name,
      createdAt: row.createdAt.toISOString(),
      title: parsed.title,
      body: parsed.body.slice(0, BODY_MAX_CHARS),
      bodyTruncated: parsed.body.length > BODY_MAX_CHARS,
      source: parsed.source,
      hasImage: Boolean(row.images),
    };
  });

  return {
    items,
    nextCursor: items.length > 0 ? items[items.length - 1].createdAt : null,
    hasMore,
  };
}

/** 是否存在任何打了新闻标签的频道(前端据此决定是否显示入口) */
export async function hasNewsChannel(): Promise<boolean> {
  const n = await prisma.channel.count({
    where: { category: NEWS_CATEGORY, isActive: true },
  });
  return n > 0;
}
