import { prisma } from "@/lib/db";
import { excludeNewsRelation } from "@/lib/channel-category";

/**
 * 全频道个股提及检索 —— 个股 AI 诊断卡的数据源。
 *
 * 与 research-search 的 searchResearchHot 区别:这里**不限 research 频道**,覆盖全部
 * 上架激活频道(尤其大成路/复盘哥等 KOL 盘面源,散户更关心),近 N 天内在正文 / OCR /
 * 链接抽取文本里提到该股的消息。只读聚合,供上层喂给 LLM 生成人话诊断。
 */

const LOOKBACK_DAYS = 7;
const LIMIT = 70;

export interface StockMention {
  channelName: string;
  category: string | null; // research | kol | macro | null
  content: string;
  createdAt: string;
}

export interface StockMentionResult {
  query: string;
  count: number;
  channels: string[];
  items: StockMention[];
}

function clip(value: string, max = 280): string {
  const s = value.replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

export async function searchStockMentions(query: string): Promise<StockMentionResult> {
  const q = String(query ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  if (q.length < 2) return { query: q, count: 0, channels: [], items: [] };

  const start = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const rows = await prisma.message.findMany({
    where: {
      createdAt: { gte: start },
      channel: { isActive: true, isListed: true, ...excludeNewsRelation },
      OR: [
        { content: { contains: q, mode: "insensitive" } },
        { imagesList: { some: { ocrText: { contains: q, mode: "insensitive" } } } },
        { links: { some: { extractedText: { contains: q, mode: "insensitive" } } } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take: LIMIT,
    select: {
      content: true,
      createdAt: true,
      channel: { select: { name: true, category: true } },
    },
  });

  const items: StockMention[] = rows.map((row) => ({
    channelName: row.channel.name,
    category: row.channel.category,
    content: clip(row.content),
    createdAt: row.createdAt.toISOString(),
  }));
  const channels = Array.from(new Set(items.map((i) => i.channelName)));

  return { query: q, count: items.length, channels, items };
}
