export interface ChannelBadgeInfo {
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  investmentStyle: string | null;
  hasUnread: boolean;
  isStarred: boolean;
  lastReadAt: string | null;
  lastMessageAt: string | null;
}

export interface ChannelFeedMeta {
  name: string;
  icon: string | null;
  description: string | null;
}

export interface ChannelFeedMessage {
  id: string;
  content: string;
  images: string | null;
  createdAt: string;
  imagesList: { imageKey: string; ocrText: string | null }[];
}

export interface ChannelFeed {
  channel: ChannelFeedMeta | null;
  messages: ChannelFeedMessage[];
  lastReadAt: string | null;
  focusMessageId?: string | null;
  pagination: {
    page: number;
    pageSize: number;
    total: number | null;
    totalPages: number | null;
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export interface ChannelSearchResult {
  messageId: string;
  channelId: string;
  channelName: string;
  channelIcon: string | null;
  createdAt: string;
  snippet: string;
}

export interface ChannelSearchPage {
  items: ChannelSearchResult[];
  hasMore: boolean;
  nextCursor: string | null;
}
