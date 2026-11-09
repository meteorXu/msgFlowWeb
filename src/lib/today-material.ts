import { prisma } from "@/lib/db";
import { appendUniqueOcrText } from "@/lib/text-normalize";
import { excludeNewsRelation } from "@/lib/channel-category";

/**
 * 取"今天各群盘面讨论材料" —— 盘后复盘 / 题材聚合 / 情绪温度 / 个性化早晚报共用。
 * 全部上架激活频道近 N 小时消息(正文 + 成功 OCR 文本),拼成喂 LLM 的材料串。
 */
export interface TodayMaterial {
  material: string;
  count: number;
  /** 纳入材料里最新一条消息的时间 —— 增量刷新时用它当游标 */
  cursor: string | null;
}

/** 今天交易日起点:北京时间今天 09:00 对应的 UTC 时刻。 */
export function tradingDayStartUtc(now: Date = new Date()): Date {
  const bj = new Date(now.getTime() + 8 * 3600_000); // 平移到北京"墙上时间"
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate(), 1, 0, 0)); // 09:00 北京 = 01:00 UTC
}

/**
 * 某个交易日 09:00（北京）对应的 UTC 时刻。
 *
 * 复盘重生成历史日期时要用它 —— 之前写死"今天"，结果重建 11-09 的复盘
 * 拿的是 11-10 的讨论，等于把两天的材料混在一起。
 */
export function tradingDayStartUtcFor(dateLabel: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateLabel);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 1, 0, 0));
}

/**
 * 某个交易日的材料窗口上界 = 次日 09:00（北京）。
 *
 * 收盘后到次日开盘前那段的复盘讨论，也算这一天 —— 用户要在 09:00 之前
 * 看到的就是这一晚聊出来的内容。
 */
export function tradingDayEndUtcFor(dateLabel: string): Date | null {
  const start = tradingDayStartUtcFor(dateLabel);
  if (!start) return null;
  return new Date(start.getTime() + 24 * 3600_000);
}

/** 北京时间今天 00:00 对应的 UTC 时刻。 */
export function beijingMidnightUtc(now: Date = new Date()): Date {
  const bj = new Date(now.getTime() + 8 * 3600_000);
  return new Date(Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate()) - 8 * 3600_000);
}

export async function gatherTodayMaterial(
  opts: { hours?: number; since?: Date; until?: Date; max?: number; perMsgLen?: number } = {},
): Promise<TodayMaterial> {
  const hours = opts.hours ?? 13;
  const max = opts.max ?? 80;
  const perMsgLen = opts.perMsgLen ?? 240;
  const start = opts.since ?? new Date(Date.now() - hours * 3600_000);
  const rows = await prisma.message.findMany({
    where: {
      createdAt: {
        gte: start,
        ...(opts.until ? { lte: opts.until } : {}),
      },
      channel: { isActive: true, isListed: true, ...excludeNewsRelation },
    },
    orderBy: { createdAt: "desc" },
    // 取的行数要跟着 max 走 —— 之前固定 400，复盘只要 120 条，
    // 白查了 280 条再丢掉。
    take: Math.max(400, max),
    select: {
      content: true,
      createdAt: true,
      channel: { select: { name: true } },
      imagesList: { where: { ocrStatus: "success" }, select: { ocrText: true } },
    },
  });
  // 游标 = 纳入材料里最新一条消息的时间（rows 已按 createdAt desc 排序）。
  // 增量刷新时用它当起点，只取这之后新增的讨论。
  const cursor = rows.length > 0 ? rows[0].createdAt.toISOString() : null;
  const items = rows
    .map((r) => {
      const text = appendUniqueOcrText(
        r.content,
        r.imagesList.map((i) => i.ocrText).filter((t): t is string => Boolean(t)),
      )
        .replace(/\s+/g, " ")
        .trim();
      return text ? `〔${r.channel.name}〕${text.slice(0, perMsgLen)}` : "";
    })
    .filter(Boolean)
    .slice(0, max);
  return { material: items.join("\n"), count: items.length, cursor };
}
