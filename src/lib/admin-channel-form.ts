import { normalizePollTier, type PollTier } from "@/lib/poll-tier";

export interface ParsedChatId {
  chat_id: string;
  chat_group_name?: string;
}

export interface ChannelFormData {
  name: string;
  kolNickname: string;
  description: string;
  icon: string;
  feishuChatIds: string;
  chatId: string;
  chatGroupName: string;
  monthlyCost: number;
  weight: number;
  isActive: boolean;
  isListed: boolean;
  ocrEnabled: boolean;
  /** 关掉后仍打盘前计划/研报等标签，只是不再产生盘中买卖与模拟盘成交 */
  signalsEnabled: boolean;
  isResearch: boolean;
  isNews: boolean;
  initTime: string;
  /** 拉取档位：决定 worker 多久拉一次这个频道 */
  pollTier: PollTier;
}

export const DEFAULT_CHANNEL_FORM_DATA: ChannelFormData = {
  name: "",
  kolNickname: "",
  description: "",
  icon: "",
  feishuChatIds: "",
  chatId: "",
  chatGroupName: "",
  monthlyCost: 10,
  weight: 5,
  isActive: true,
  isListed: true,
  ocrEnabled: true,
  signalsEnabled: true,
  isResearch: false,
  isNews: false,
  initTime: "",
  pollTier: "normal",
};

export const CHANNEL_ICON_OPTIONS = [
  "📢",
  "📰",
  "📊",
  "📈",
  "📉",
  "💹",
  "🏦",
  "🏛️",
  "🧠",
  "🔎",
  "📌",
  "⭐",
  "🔥",
  "⚡",
  "🎯",
  "💡",
  "🧾",
  "📑",
  "📚",
  "🎙️",
  "🎧",
  "🔊",
  "📺",
  "🌏",
  "🧭",
  "🧪",
  "🤖",
  "💬",
  "🛎️",
  "🔔",
  "📦",
  "🚀",
  "🗂️",
  "📎",
  "📡",
  "🌐",
  "🔍",
  "💰",
  "🕯️",
  "🐱",
  "🐆",
  "🛣️",
  "🌊",
  "🌅",
  "🍊",
  "💗",
  "⛏️",
  "⚔️",
  "🎓",
  "🔭",
  "🧮",
  "🏹",
  "🧱",
  // 牛熊与动物(便于按风格区分)
  "🐂", "🐻", "🐉", "🐯", "🦁", "🦅", "🦉", "🦊", "🐺", "🐢",
  "🐬", "🐳", "🦈", "🐝", "🦄", "🐰", "🦌", "🐭", "🐹", "🦔",
  // 货币与金融器物
  "💵", "💴", "💶", "💷", "🪙", "💳", "🧧", "🏧", "⚖️", "📐",
  "📏", "🔗", "⛓️", "🧲", "🪜", "🧰",
  // 行业/产业(制造、汽车、能源、医药、半导体、航天等)
  "🏭", "🚗", "✈️", "🛢️", "⛽", "🔋", "💊", "🩺", "🏥", "🏗️",
  "🚜", "🛰️", "🖥️", "💻", "📱", "⌨️", "💾", "🔌", "⚙️", "🛠️",
  "🔧", "🪛", "🔬", "🧫", "🌡️", "🪐", "⚛️",
  // 自然/航海/农林
  "☀️", "🌙", "⛅", "❄️", "⚓", "🚢", "🏔️", "🌋", "🌲", "🌳",
  "🌾", "🍇", "🍷", "☕",
  // 角色/荣誉/策略
  "🧙", "🧑‍💻", "👨‍💼", "🕵️", "🎩", "👑", "🏆", "🥇", "🏅", "🔱",
  "🗝️", "🧩", "🎲", "🃏", "♟️", "🧨", "✨", "🌟", "💫", "🧯",
  "🛡️", "⚜️", "🔰",
  // 100 additional market, industry, finance, nature, and animal icons
  "📍", "🗺️", "🧷", "🧿", "🔖", "📝", "📋", "📒", "📓", "📔",
  "📕", "📗", "📘", "📙", "📖", "📜", "🗞️", "💼", "🗃️", "🗄️",
  "🗓️", "⏱️", "⏳", "⌛", "⏰", "📣", "📯", "🎛️", "🎚️", "📶",
  "📲", "☎️", "📞", "💸", "💎", "💍", "🏷️", "🎁", "🎟️", "🪪",
  "🛒", "🛍️", "🏪", "🏬", "🏢", "🏠", "🏘️", "🏙️", "🌆", "🌇",
  "📥", "📤", "🖨️", "🖱️", "🧬", "🦾", "🦿", "🤝", "🧑‍🔬", "🧑‍🚀",
  "👨‍🚒", "👩‍⚕️", "🧑‍⚖️", "👨‍🏫", "👩‍💼", "🧑‍🌾", "👷", "🛩️", "🚁", "🚂",
  "🚆", "🚇", "🚉", "🚛", "🚚", "🚌", "🏎️", "🚲", "🛵", "🔩",
  "⚒️", "🪚", "🪵", "🪨", "🌞", "🌤️", "💨", "🌬️", "🌧️", "🌩️",
  "🐲", "🐍", "🐎", "🐏", "🐐", "🐖", "🐓", "🦃", "🦜", "🦢",
] as const;

export function parseChatIds(chatIdsStr: string): ParsedChatId[] {
  try {
    const parsed = JSON.parse(chatIdsStr);
    if (Array.isArray(parsed)) return parsed;
    return String(parsed)
      .split(",")
      .map((id) => ({ chat_id: id.trim() }))
      .filter((entry) => entry.chat_id);
  } catch {
    if (chatIdsStr.includes(",")) {
      return chatIdsStr
        .split(",")
        .map((id) => ({ chat_id: id.trim() }))
        .filter((entry) => entry.chat_id);
    }
    return chatIdsStr.trim() ? [{ chat_id: chatIdsStr.trim() }] : [];
  }
}

export function firstChatId(chatIdsStr: string): ParsedChatId {
  return parseChatIds(chatIdsStr).find((entry) => entry.chat_id) ?? { chat_id: "" };
}

export function buildFeishuChatIds(chatId: string, chatGroupName: string, fallbackName: string): string {
  return JSON.stringify([
    {
      chat_id: chatId.trim(),
      chat_group_name: chatGroupName.trim() || fallbackName.trim(),
    },
  ]);
}

export function buildChannelPayload(formData: ChannelFormData) {
  return {
    ...formData,
    kolNickname: formData.kolNickname.trim() || null,
    pollTier: normalizePollTier(formData.pollTier),
    isListed: formData.isResearch ? false : formData.isListed,
    category: formData.isResearch ? "research" : formData.isNews ? "news" : null,
    feishuChatIds: buildFeishuChatIds(formData.chatId, formData.chatGroupName, formData.name),
  };
}
