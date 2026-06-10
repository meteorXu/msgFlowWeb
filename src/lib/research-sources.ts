import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";

const LOOKBACK_DAYS = 5;
const MAX_MESSAGES = 160;
const EXPECTED_RESEARCH_CHANNEL_NAMES = ["机构信息", "机构小密圈", "嗅嗅挖金", "黑火信息差"];

export interface ResearchSourceChannel {
  id: string | null;
  name: string;
  icon: string | null;
  latestMessageAt: string | null;
  recentMessageCount: number;
  initialized: boolean;
}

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

export interface ResearchSourceOverview {
  channels: ResearchSourceChannel[];
  timeline: ResearchSourceDayGroup[];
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

export async function listResearchSourceOverview(): Promise<ResearchSourceOverview> {
  const channels = await prisma.channel.findMany({
    where: { isActive: true, category: "research" },
    orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
    select: { id: true, name: true, icon: true },
  });

  const channelMap = new Map(channels.map((channel) => [channel.id, channel]));
  const start = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3_600_000);

  const messages = channels.length
    ? await prisma.message.findMany({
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
      })
    : [];

  logInfo("research_sources", "timeline_query", {
    channelCount: channels.length,
    expectedChannelCount: EXPECTED_RESEARCH_CHANNEL_NAMES.length,
    missingChannels: EXPECTED_RESEARCH_CHANNEL_NAMES.filter(
      (name) => !channels.some((channel) => channel.name === name),
    ),
    messageCount: messages.length,
    messagesWithLinks: messages.filter((message) => message.links.length > 0).length,
  });

  const recentCountByChannel = new Map<string, number>();
  const latestByChannel = new Map<string, string>();
  const grouped = new Map<string, ResearchSourceDayGroup>();
  for (const message of messages) {
    recentCountByChannel.set(message.channelId, (recentCountByChannel.get(message.channelId) ?? 0) + 1);
    if (!latestByChannel.has(message.channelId)) {
      latestByChannel.set(message.channelId, message.createdAt.toISOString());
    }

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

  const channelByName = new Map(channels.map((channel) => [channel.name, channel]));
  const expectedChannels = EXPECTED_RESEARCH_CHANNEL_NAMES.map((name) => {
    const channel = channelByName.get(name);
    return {
      id: channel?.id ?? null,
      name,
      icon: channel?.icon ?? null,
      latestMessageAt: channel ? latestByChannel.get(channel.id) ?? null : null,
      recentMessageCount: channel ? recentCountByChannel.get(channel.id) ?? 0 : 0,
      initialized: Boolean(channel),
    };
  });

  const extraChannels = channels
    .filter((channel) => !EXPECTED_RESEARCH_CHANNEL_NAMES.includes(channel.name))
    .map((channel) => ({
      id: channel.id,
      name: channel.name,
      icon: channel.icon,
      latestMessageAt: latestByChannel.get(channel.id) ?? null,
      recentMessageCount: recentCountByChannel.get(channel.id) ?? 0,
      initialized: true,
    }));

  return {
    channels: [...expectedChannels, ...extraChannels],
    timeline: Array.from(grouped.values()).sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1)),
  };
}

export async function listResearchSourceTimeline(): Promise<ResearchSourceDayGroup[]> {
  return (await listResearchSourceOverview()).timeline;
}
