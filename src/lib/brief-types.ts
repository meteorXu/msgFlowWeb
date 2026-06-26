export interface BriefWindow {
  startIso: string;
  endIso: string;
  startLabel: string;
  endLabel: string;
}

export interface BriefLink {
  id: string;
  url: string;
  urlType: string;
  extractedText: string | null;
  fetchStatus: string;
  errorMessage: string | null;
}

export interface BriefMessage {
  id: string;
  channelId: string;
  channelName: string;
  content: string;
  createdAt: string;
  links: BriefLink[];
  ocrTexts: string[];
}

export interface BriefWordCloud {
  word: string;
  count: number;
}

export interface BriefTemperature {
  raw: Record<string, unknown> | null;
  summary: string | null;
}

export interface BriefTopPath {
  path: string;
  events: number;
  totalDurationMs: number;
}

export interface BriefSourceInfo {
  channelCount: number;
  channelNames: string[];
  messageCount: number;
  excludedChannelNames: string[];
}

export interface PremarketChannelSummary {
  channelId: string;
  channelName: string;
  messageCount: number;
  summary: string;
}

export interface BriefData {
  window: BriefWindow;
  source: BriefSourceInfo;
  bigVMessages: BriefMessage[];
  messages: BriefMessage[];
  premarketChannelSummaries: PremarketChannelSummary[];
  wordCloud: BriefWordCloud[];
  temperature: BriefTemperature;
  topPaths: BriefTopPath[];
}
