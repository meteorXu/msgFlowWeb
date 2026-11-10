import { cachedJson } from "@/lib/cache";
import { excludeNewsRelation } from "@/lib/channel-category";
import { prisma } from "@/lib/db";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { detectTradingSignals, isPlanAction } from "@/lib/trading-signal";
import { planWindowStartUtc } from "@/lib/session-window";

/**
 * 盘前计划 / 复盘的消息。
 *
 * 这两类消息说的是「还没发生的事」和「回头看」，
 * 和盘中已经成交的买卖必须分开 —— 页面按 channel 分组原样展示，
 * 不做任何改写，读者要看到的就是群里的原话。
 */

export interface PlanMessage {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  /** 原封不动的正文 */
  content: string;
  createdAt: string;
  kind: "plan" | "review";
  /** 命中的标记词，用来告诉读者「为什么算计划」 */
  matched: string[];
  hasImage: boolean;
}

export interface PlanChannelGroup {
  channelId: string;
  name: string;
  icon: string | null;
  messages: PlanMessage[];
}

export interface PlanMessageResult {
  windowStart: string;
  windowEnd: string;
  groups: PlanChannelGroup[];
  total: number;
  planCount: number;
  reviewCount: number;
}

/** 单次最多取多少条候选消息（按时间倒序）。 */
const MAX_CANDIDATES = 2000;
/** 每个频道最多保留多少条，避免一个话痨频道刷屏。 */
const MAX_PER_CHANNEL = 12;

export async function getPlanMessages(now = new Date()): Promise<PlanMessageResult> {
  // 这个页面每次打开都要扫上千条消息，缓存 5 分钟。
  // 计划消息本身是收盘后陆续发的，5 分钟的延迟看不出来。
  const bucket = Math.floor(now.getTime() / (5 * 60_000));
  return cachedJson(`plans:by-channel:${bucket}`, 5 * 60, () => loadPlanMessages(now));
}

async function loadPlanMessages(now: Date): Promise<PlanMessageResult> {
  const start = await planWindowStartUtc(now);

  const rows = await prisma.message.findMany({
    where: {
      createdAt: { gte: start, lte: now },
      // 7×24 快讯是纯新闻推送频道，不参与 KOL 口径的统计
      channel: { isActive: true, isListed: true, ...excludeNewsRelation },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_CANDIDATES,
    select: {
      id: true,
      content: true,
      createdAt: true,
      images: true,
      channel: { select: { id: true, name: true, icon: true } },
      imagesList: {
        where: { ocrStatus: "success" },
        select: { ocrText: true },
      },
    },
  });

  const groups = new Map<string, PlanChannelGroup>();
  let planCount = 0;
  let reviewCount = 0;

  for (const row of rows) {
    const content = appendUniqueOcrText(
      row.content,
      row.imagesList.map((image) => image.ocrText),
    );
    if (!content.trim()) continue;

    // 参考时间用消息自己的发送时间 —— 「11.10 策略」里的日期
    // 是不是即将到来的交易日，要相对这条消息发出的时候算。
    const signal = detectTradingSignals(content, { reference: row.createdAt });
    if (!signal || !isPlanAction(signal.action)) continue;

    const kind = signal.action === "review" ? "review" : "plan";
    if (kind === "plan") planCount += 1;
    else reviewCount += 1;

    const group = groups.get(row.channel.id) ?? {
      channelId: row.channel.id,
      name: row.channel.name,
      icon: row.channel.icon,
      messages: [],
    };
    if (group.messages.length >= MAX_PER_CHANNEL) continue;
    group.messages.push({
      id: row.id,
      channelId: row.channel.id,
      channelName: row.channel.name,
      channelIcon: row.channel.icon,
      content,
      createdAt: row.createdAt.toISOString(),
      kind,
      matched: signal.matched,
      hasImage: Boolean(row.images),
    });
    groups.set(row.channel.id, group);
  }

  const list = Array.from(groups.values()).sort((a, b) => {
    const lastA = a.messages[0]?.createdAt ?? "";
    const lastB = b.messages[0]?.createdAt ?? "";
    return lastB.localeCompare(lastA);
  });

  return {
    windowStart: start.toISOString(),
    windowEnd: now.toISOString(),
    groups: list,
    total: planCount + reviewCount,
    planCount,
    reviewCount,
  };
}
