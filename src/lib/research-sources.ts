import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";

const LOOKBACK_DAYS = 5;
const MAX_MESSAGES = 160;

export interface ResearchSourceItem {
  id: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  content: string;
  createdAt: string;
  links: {
    id: string;
    url: string;
    urlType: string;
    fetchStatus: string;
  }[];
}

export interface ResearchSourceDayGroup {
  dateKey: string;
  dateLabel: string;
  items: ResearchSourceItem[];
}

function formatDateKey(date: Date): string {
  return date.toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" });
}

function formatDateLabel(date: Date): string {
  return date.toLocaleDateString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
}

export async function listResearchSourceTimeline(): Promise<ResearchSourceDayGroup[]> {
  const channels = await prisma.channel.findMany({
    where: { isActive: true, category: "research" },
    select: { id: true, name: true, icon: true },
  });
  if (!channels.length) return [];

  const channelMap = new Map(channels.map((channel) => [channel.id, channel]));
  const start = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3_600_000);

  const messages = await prisma.message.findMany({
    where: {
      channelId: { in: channels.map((channel) => channel.id) },
      createdAt: { gte: start },
    },
    orderBy: { createdAt: "desc" },
    take: MAX_MESSAGES,
    select: {
      id: true,
      channelId: true,
      content: true,
      createdAt: true,
      links: {
        select: {
          id: true,
          url: true,
          urlType: true,
          fetchStatus: true,
        },
      },
    },
  });

  logInfo("research_sources", "timeline_query", {
    channelCount: channels.length,
    messageCount: messages.length,
    messagesWithLinks: messages.filter((message) => message.links.length > 0).length,
  });

  const grouped = new Map<string, ResearchSourceDayGroup>();
  for (const message of messages) {
    const dateKey = formatDateKey(message.createdAt);
    const existing = grouped.get(dateKey);
    const channel = channelMap.get(message.channelId);
    const item: ResearchSourceItem = {
      id: message.id,
      channelId: message.channelId,
      channelName: channel?.name ?? "未知信源",
      channelIcon: channel?.icon ?? null,
      content: message.content.trim(),
      createdAt: message.createdAt.toISOString(),
      links: message.links,
    };

    if (existing) {
      existing.items.push(item);
      continue;
    }

    grouped.set(dateKey, {
      dateKey,
      dateLabel: formatDateLabel(message.createdAt),
      items: [item],
    });
  }

  return Array.from(grouped.values()).sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1));
}
