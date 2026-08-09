import { prisma } from "@/lib/db";
import { logInfo } from "@/lib/server-log";

const LOOKBACK_DAYS = 5;
const MAX_TIMELINE_MESSAGES = 160;
const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".webm", ".aac", ".flac", ".ogg"];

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

export interface ResearchSourceStats {
  messageCount: number;
  linkCount: number;
  audioLinkCount: number;
  latestUpdateAt: string | null;
}

export interface ResearchSourceOverview {
  channels: ResearchSourceChannel[];
  timeline: ResearchSourceDayGroup[];
  stats: ResearchSourceStats;
}

type ResearchChannelRecord = {
  id: string;
  name: string;
  icon: string | null;
};

type ResearchRecentChannelStat = {
  channelId: string;
  _count: { _all: number };
  _max: { createdAt: Date | null };
};

type ResearchTimelineMessageRecord = {
  id: string;
  channelId: string;
  content: string;
  createdAt: Date;
  links: {
    id: string;
    url: string;
    urlType: string;
    fetchStatus: string;
  }[];
};

type ResearchRecentLinkRecord = {
  url: string;
};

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

function isAudioUrl(url: string): boolean {
  const normalized = url.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => normalized.includes(ext));
}

function cleanTimelineLinkUrl(rawUrl: string): string {
  return String(rawUrl || "")
    .trim()
    .replace(/,fileName\s*=.*$/i, "")
    .replace(/,filename\s*=.*$/i, "")
    .replace(/,name\s*=.*$/i, "")
    .replace(/,objectName\s*=.*$/i, "")
    .replace(/,downloadName\s*=.*$/i, "")
    .replace(/,attname\s*=.*$/i, "")
    .replace(/&amp;/gi, "&")
    .replace(/[),.;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001\uff09\u300b\u3011\u201d\u2019]+$/, "");
}

export function buildResearchSourceOverviewData(params: {
  channels: ResearchChannelRecord[];
  recentChannelStats: ResearchRecentChannelStat[];
  timelineMessages: ResearchTimelineMessageRecord[];
  recentLinks: ResearchRecentLinkRecord[];
}): ResearchSourceOverview {
  const { channels, recentChannelStats, timelineMessages, recentLinks } = params;
  const channelMap = new Map(channels.map((channel) => [channel.id, channel]));
  const recentCountByChannel = new Map(
    recentChannelStats.map((entry) => [entry.channelId, entry._count._all]),
  );
  const latestByChannel = new Map(
    recentChannelStats
      .filter((entry) => entry._max.createdAt)
      .map((entry) => [entry.channelId, entry._max.createdAt!.toISOString()]),
  );

  const grouped = new Map<string, ResearchSourceDayGroup>();
  for (const message of timelineMessages) {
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
      links: message.links
        .map((link) => ({ ...link, url: cleanTimelineLinkUrl(link.url) }))
        .filter((link) => link.url),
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

  const latestUpdateAt = recentChannelStats
    .map((entry) => entry._max.createdAt)
    .filter((value): value is Date => Boolean(value))
    .sort((a, b) => a.getTime() - b.getTime())
    .at(-1)
    ?.toISOString() ?? null;

  return {
    channels: channels.map((channel) => ({
      id: channel.id,
      name: channel.name,
      icon: channel.icon,
      latestMessageAt: latestByChannel.get(channel.id) ?? null,
      recentMessageCount: recentCountByChannel.get(channel.id) ?? 0,
      initialized: true,
    })),
    timeline: Array.from(grouped.values()).sort((a, b) => (a.dateKey < b.dateKey ? 1 : -1)),
    stats: {
      messageCount: recentChannelStats.reduce((sum, entry) => sum + entry._count._all, 0),
      linkCount: recentLinks.length,
      audioLinkCount: recentLinks.filter((link) => isAudioUrl(link.url)).length,
      latestUpdateAt,
    },
  };
}

export async function listResearchSourceOverview(): Promise<ResearchSourceOverview> {
  const channels = await prisma.channel.findMany({
    where: { isActive: true, category: "research" },
    orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
    select: { id: true, name: true, icon: true },
  });

  const start = new Date(Date.now() - LOOKBACK_DAYS * 24 * 3_600_000);
  const channelIds = channels.map((channel) => channel.id);

  const recentChannelStats = channelIds.length
    ? await prisma.message.groupBy({
        by: ["channelId"],
        where: {
          channelId: { in: channelIds },
          createdAt: { gte: start },
        },
        _count: { _all: true },
        _max: { createdAt: true },
      })
    : [];

  const recentLinks = channelIds.length
    ? await prisma.messageLink.findMany({
        where: {
          message: {
            channelId: { in: channelIds },
            createdAt: { gte: start },
          },
        },
        select: { url: true },
      })
    : [];

  const timelineMessages = channelIds.length
    ? await prisma.message.findMany({
        where: {
          channelId: { in: channelIds },
          createdAt: { gte: start },
        },
        orderBy: { createdAt: "desc" },
        take: MAX_TIMELINE_MESSAGES,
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
    recentMessageCount: recentChannelStats.reduce((sum, entry) => sum + entry._count._all, 0),
    recentLinkCount: recentLinks.length,
    timelineMessageCount: timelineMessages.length,
    timelineMessagesWithLinks: timelineMessages.filter((message) => message.links.length > 0).length,
  });

  return buildResearchSourceOverviewData({
    channels,
    recentChannelStats,
    timelineMessages,
    recentLinks,
  });
}

export async function listResearchSourceTimeline(): Promise<ResearchSourceDayGroup[]> {
  return (await listResearchSourceOverview()).timeline;
}
