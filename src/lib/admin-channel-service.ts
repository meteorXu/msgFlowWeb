import { prisma } from "@/lib/db";
import { parseChatIds } from "@/lib/admin-channel-form";
import { compensateChannelUnlisting } from "@/lib/subscription-compensation";
import { normalizePollTier } from "@/lib/poll-tier";

export class AdminChannelError extends Error {
  constructor(
    public readonly code: "VALIDATION" | "DUPLICATE_CHAT_ID",
    message: string,
  ) {
    super(message);
    this.name = "AdminChannelError";
  }
}

type ChannelInput = {
  name?: unknown;
  kolNickname?: unknown;
  description?: unknown;
  icon?: unknown;
  feishuChatIds?: unknown;
  chatId?: unknown;
  chatGroupName?: unknown;
  monthlyCost?: unknown;
  weight?: unknown;
  isActive?: unknown;
  isListed?: unknown;
  ocrEnabled?: unknown;
  initTime?: unknown;
  category?: unknown;
  pollTier?: unknown;
};

type AdminChannelRow = {
  id: string;
  name: string;
  kolNickname: string | null;
  description: string | null;
  icon: string | null;
  isActive: boolean;
  isListed: boolean;
  ocrEnabled: boolean;
  feishuChatIds: string;
  monthlyCost: number;
  weight: number;
  initTime: string | null;
  category: string | null;
  pollTier: string;
  createdAt: Date;
  updatedAt: Date;
  subscriberCount: bigint;
  messageCount: bigint;
  latestMessageAt: Date | null;
};

export function normalizeFeishuChatIds(input: ChannelInput): string {
  if (typeof input.feishuChatIds === "string" && input.feishuChatIds.trim()) {
    return input.feishuChatIds.trim();
  }
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  if (!chatId) return "";
  return JSON.stringify([
    {
      chat_id: chatId,
      chat_group_name: (
        typeof input.chatGroupName === "string" && input.chatGroupName.trim()
          ? input.chatGroupName
          : typeof input.name === "string"
            ? input.name
            : ""
      ).trim(),
    },
  ]);
}

export function normalizeAdminChannelInput(input: ChannelInput, mode: "create" | "update") {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const feishuChatIds = normalizeFeishuChatIds(input);
  if (!name || !feishuChatIds) {
    throw new AdminChannelError("VALIDATION", "Name and feishuChatIds are required");
  }

  const category: string | null = input.category === "research"
    ? "research"
    : typeof input.category === "string" && input.category
      ? input.category
      : null;
  return {
    name,
    kolNickname: typeof input.kolNickname === "string" && input.kolNickname.trim()
      ? input.kolNickname.trim()
      : null,
    description: typeof input.description === "string" && input.description ? input.description : null,
    icon: typeof input.icon === "string" && input.icon ? input.icon : null,
    feishuChatIds,
    monthlyCost: typeof input.monthlyCost === "number" ? input.monthlyCost : 10,
    weight: typeof input.weight === "number" ? input.weight : 5,
    ...(mode === "update" ? { isActive: typeof input.isActive === "boolean" ? input.isActive : true } : {}),
    isListed: category === "research" ? false : (typeof input.isListed === "boolean" ? input.isListed : true),
    ocrEnabled: typeof input.ocrEnabled === "boolean" ? input.ocrEnabled : true,
    initTime: typeof input.initTime === "string" && input.initTime ? input.initTime : null,
    category,
    // 档位只接受 fast/normal/slow；缺失或非法一律落到 normal，
    // 这样"档位没填"不会变成"频道不采集"。
    pollTier: normalizePollTier(input.pollTier),
  };
}

export async function listAdminChannels() {
  const channels = await prisma.$queryRaw<AdminChannelRow[]>`
    SELECT
      c.id,
      c.name,
      c."kolNickname",
      c.description,
      c.icon,
      c."isActive",
      c."isListed",
      c."ocrEnabled",
      c."feishuChatIds",
      c."monthlyCost",
      c.weight,
      c."initTime",
      c.category,
      c."pollTier",
      c."createdAt",
      c."updatedAt",
      COALESCE(subs."subscriberCount", 0)::bigint AS "subscriberCount",
      COALESCE(msgs."messageCount", 0)::bigint AS "messageCount",
      latest."latestMessageAt"
    FROM "Channel" c
    LEFT JOIN (
      SELECT "channelId", COUNT(*) AS "subscriberCount"
      FROM "Subscription"
      WHERE "expiresAt" IS NULL OR "expiresAt" > NOW()
      GROUP BY "channelId"
    ) subs ON subs."channelId" = c.id
    LEFT JOIN (
      SELECT "channelId", COUNT(*) AS "messageCount"
      FROM "Message"
      GROUP BY "channelId"
    ) msgs ON msgs."channelId" = c.id
    LEFT JOIN LATERAL (
      SELECT m."createdAt" AS "latestMessageAt"
      FROM "Message" m
      WHERE m."channelId" = c.id
      ORDER BY m."createdAt" DESC
      LIMIT 1
    ) latest ON true
    ORDER BY c.weight DESC, c."createdAt" ASC
  `;

  return channels.map((channel) => ({
    ...channel,
    subscriberCount: Number(channel.subscriberCount),
    messageCount: Number(channel.messageCount),
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
    latestMessageAt: channel.latestMessageAt?.toISOString() ?? null,
  }));
}

export async function createAdminChannel(input: ChannelInput) {
  const data = normalizeAdminChannelInput(input, "create");
  await assertUniqueChatIds(data.feishuChatIds);
  return prisma.channel.create({ data });
}

export async function updateAdminChannel(id: string, input: ChannelInput, adminId?: string) {
  // 检查是否从上架→下架
  const existingChannel = await prisma.channel.findUnique({
    where: { id },
    select: { isListed: true },
  });

  const data = normalizeAdminChannelInput(input, "update");
  await assertUniqueChatIds(data.feishuChatIds, id);

  const updated = await prisma.channel.update({
    where: { id },
    data,
  });

  // 如果是下架操作，触发补偿逻辑
  if (existingChannel?.isListed && !data.isListed && adminId) {
    try {
      const result = await compensateChannelUnlisting(id, adminId);
      console.log(`[Channel Unlisting] Channel ${id} unlisted. Compensated ${result.affectedUsers} users: refund=${result.totalRefund}, compensation=${result.totalCompensation}`);
    } catch (error) {
      console.error(`[Channel Unlisting] Failed to compensate channel ${id}:`, error);
      // 不阻塞更新操作，仅记录错误
    }
  }

  return updated;
}

export async function deleteAdminChannel(id: string) {
  await prisma.channel.delete({ where: { id } });
}

async function assertUniqueChatIds(feishuChatIds: string, excludeChannelId?: string) {
  const chatIds = parseChatIds(feishuChatIds).map((entry) => entry.chat_id).filter(Boolean);
  for (const chatId of chatIds) {
    const existing = await prisma.channel.findFirst({
      where: {
        feishuChatIds: { contains: chatId },
        ...(excludeChannelId ? { id: { not: excludeChannelId } } : {}),
      },
      select: { name: true },
    });
    if (existing) {
      throw new AdminChannelError(
        "DUPLICATE_CHAT_ID",
        `chat_id ${chatId} 已被频道「${existing.name}」使用，请修改 Chat ID 后再创建`,
      );
    }
  }
}
