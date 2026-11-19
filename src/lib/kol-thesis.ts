/**
 * kol-thesis.ts - A 视角:KOL 观点追踪数据聚合。
 *
 * 输入:channelId + 时间窗(默认 30 天)
 * 输出:该 KOL 在窗口内的标的提及统计 + 关联消息
 *
 * 不调 LLM;纯 SQL + 字符串扫描。
 * 用 stock_names.json 作为标的字典。
 */

import { prisma } from "@/lib/db";
import { promises as fs } from "fs";
import path from "path";

const STOCK_NAMES_PATH = path.join(process.cwd(), "stock_names.json");

export interface StockMention {
  name: string;
  count: number;
  messages: { id: string; content: string; createdAt: string }[];
}

export interface KolThesisResult {
  channelId: string;
  channelName: string;
  windowDays: number;
  totalMessages: number;
  topStocks: StockMention[];
  generatedAt: string;
}

let _namesCache: { names: string[]; regex: RegExp } | null = null;

async function loadStockNames(): Promise<{ names: string[]; regex: RegExp }> {
  if (_namesCache) return _namesCache;
  const raw = await fs.readFile(STOCK_NAMES_PATH, "utf-8");
  const obj = JSON.parse(raw);
  // 新结构：{ stocks: [{code, name, pinyin}] }；老结构：{ names: [...] }
  const names: string[] = Array.isArray(obj)
    ? obj
    : Array.isArray(obj?.stocks)
      ? obj.stocks.map((row: { name: string }) => row.name)
      : Array.isArray(obj?.names)
        ? obj.names
        : [];
  // 去重 + 按字符长度倒序(防止"中际"匹配"中际旭创"前先吃掉)
  const unique = Array.from(new Set(names)).sort((a, b) => b.length - a.length);
  // 转义 regex 特殊字符
  const escaped = unique.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  // 用一个大的 union 正则一次扫描,加 boundary 防止"中信"吃掉"中信证券"
  // 中文没有 \b,改用 lookbehind/lookahead 排除中文字符
  const regex = new RegExp(
    `(?<![\\u4e00-\\u9fffA-Za-z0-9])(${escaped.join("|")})(?![\\u4e00-\\u9fffA-Za-z0-9])`,
    "g",
  );
  _namesCache = { names: unique, regex };
  return _namesCache;
}

export async function computeKolThesis(
  channelId: string,
  windowDays = 30,
  topN = 10,
): Promise<KolThesisResult> {
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { id: true, name: true },
  });
  if (!channel) {
    return {
      channelId,
      channelName: "(unknown)",
      windowDays,
      totalMessages: 0,
      topStocks: [],
      generatedAt: new Date().toISOString(),
    };
  }

  const since = new Date(Date.now() - windowDays * 24 * 3_600_000);

  const [totalMessages, messages, { regex }] = await Promise.all([
    prisma.message.count({
      where: { channelId, createdAt: { gte: since } },
    }),
    prisma.message.findMany({
      where: { channelId, createdAt: { gte: since } },
      select: { id: true, content: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 2000, // 上限,避免单 KOL 拉太多
    }),
    loadStockNames(),
  ]);

  const byName = new Map<string, { count: number; messages: StockMention["messages"] }>();
  for (const m of messages) {
    if (!m.content) continue;
    const seenInThisMessage = new Set<string>();
    let match: RegExpExecArray | null;
    // 每次 new 一个 regex 防止 lastIndex 串
    const r = new RegExp(regex.source, "g");
    while ((match = r.exec(m.content)) !== null) {
      const name = match[1];
      if (seenInThisMessage.has(name)) continue;
      seenInThisMessage.add(name);
      const entry = byName.get(name) ?? { count: 0, messages: [] };
      entry.count += 1;
      if (entry.messages.length < 3) {
        entry.messages.push({
          id: m.id,
          content: m.content.length > 300 ? m.content.slice(0, 300) + "…" : m.content,
          createdAt: m.createdAt.toISOString(),
        });
      }
      byName.set(name, entry);
    }
  }

  const topStocks: StockMention[] = Array.from(byName.entries())
    .map(([name, v]) => ({ name, count: v.count, messages: v.messages }))
    .sort((a, b) => b.count - a.count)
    .slice(0, topN);

  return {
    channelId,
    channelName: channel.name,
    windowDays,
    totalMessages,
    topStocks,
    generatedAt: new Date().toISOString(),
  };
}
