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
  /**
   * 这条消息带的链接。
   *
   * 富文本的 href、卡片里的链接、语音/文件的下载地址，
   * 都只落在 MessageLink 表里 —— 正文里未必有 URL。
   * 频道流之前不读这张表，链接就整个消失了。
   */
  links?: { id: string; url: string; urlType: string; fetchStatus: string }[];
  /** 这条消息里的交易信号（买卖/关注/仓位/板异动/复盘/盘前计划），服务端算好 */
  tradingSignal?: {
    action:
      | "buy"
      | "sell"
      | "watch"
      | "position"
      | "board"
      | "plan"
      | "review"
      | "research"
      | "experience";
    matched: string[];
    confidence: number;
  } | null;
  /** 需要高亮的片段，偏移相对归一化后的正文 */
  tradingHighlights?: {
    start: number;
    end: number;
    tone:
      | "buy"
      | "sell"
      | "watch"
      | "position"
      | "board"
      | "plan"
      | "review"
      | "research"
      | "experience";
  }[];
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
