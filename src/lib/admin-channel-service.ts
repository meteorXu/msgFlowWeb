import { prisma } from "@/lib/db";
import { parseChatIds } from "@/lib/admin-channel-form";
import { compensateChannelUnlisting } from "@/lib/subscription-compensation";
import { normalizePollTier } from "@/lib/poll-tier";
import { enqueuePaperRebuild } from "@/lib/paper-rebuild-jobs";
import type { Prisma } from "@prisma/client";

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
  signalsEnabled?: unknown;
  holdingsReconcilePolicy?: unknown;
  initTime?: unknown;
  category?: unknown;
  pollTier?: unknown;
};

export interface ChannelSignalContextIdentity {
  name: string;
  kolNickname: string | null;
}

/**
 * A channel name or KOL nickname is classifier input, not presentation-only
 * metadata. Any change therefore starts a new immutable signal context.
 */
export function channelSignalContextChanged(
  before: ChannelSignalContextIdentity,
  after: ChannelSignalContextIdentity,
): boolean {
  return before.name !== after.name || before.kolNickname !== after.kolNickname;
}

type AdminChannelRow = {
  id: string;
  name: string;
  kolNickname: string | null;
  description: string | null;
  descriptionSource: string | null;
  descriptionRuleVersion: string | null;
  descriptionSignalContextVersion: number | null;
  descriptionGeneratedAt: Date | null;
  descriptionGenerationError: string | null;
  icon: string | null;
  isActive: boolean;
  isListed: boolean;
  ocrEnabled: boolean;
  signalsEnabled: boolean;
  holdingsReconcilePolicy: string;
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
  evidenceCount: bigint;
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
    // 研报/快讯不是交易消息源,强制关掉盘中买卖；其余频道默认开启,
    // 由管理员按频道单独调整。关闭只影响买卖与模拟盘，标签照常打。
    signalsEnabled: category === "research" || category === "news"
      ? false
      : typeof input.signalsEnabled === "boolean"
        ? input.signalsEnabled
        : true,
    // 持仓总结对账策略：默认 dry_run（只出报告），只允许显式 auto_close。
    holdingsReconcilePolicy:
      input.holdingsReconcilePolicy === "auto_close" ? "auto_close" : "dry_run",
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
      c."descriptionSource",
      c."descriptionRuleVersion",
      c."descriptionSignalContextVersion",
      c."descriptionGeneratedAt",
      c."descriptionGenerationError",
      c.icon,
      c."isActive",
      c."isListed",
      c."ocrEnabled",
      c."signalsEnabled",
      c."holdingsReconcilePolicy",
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
      COALESCE(profiles."evidenceCount", 0)::bigint AS "evidenceCount",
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
    LEFT JOIN (
      SELECT "channelId", COUNT(*) AS "evidenceCount"
      FROM "ChannelProfileEvidence"
      GROUP BY "channelId"
    ) profiles ON profiles."channelId" = c.id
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
    evidenceCount: Number(channel.evidenceCount),
    createdAt: channel.createdAt.toISOString(),
    updatedAt: channel.updatedAt.toISOString(),
    descriptionGeneratedAt: channel.descriptionGeneratedAt?.toISOString() ?? null,
    latestMessageAt: channel.latestMessageAt?.toISOString() ?? null,
  }));
}

export async function createAdminChannel(input: ChannelInput) {
  const data = normalizeAdminChannelInput(input, "create");
  await assertUniqueChatIds(data.feishuChatIds);
  return prisma.channel.create({
    data: {
      ...data,
      ...(data.description ? { descriptionSource: "manual" } : {}),
    },
  });
}

export async function updateAdminChannel(id: string, input: ChannelInput, adminId?: string) {
  const data = normalizeAdminChannelInput(input, "update");
  await assertUniqueChatIds(data.feishuChatIds, id);

  const result = await prisma.$transaction(async (tx) => {
    // Lock the identity row before comparing it. Otherwise a concurrent
    // classifier or admin update can commit between our read and write.
    const existingRows = await tx.$queryRaw<Array<{
      id: string;
      name: string;
      kolNickname: string | null;
      description: string | null;
      isListed: boolean;
      signalsEnabled: boolean;
      signalContextVersion: number;
    }>>`
      SELECT id, name, "kolNickname", description, "isListed", "signalsEnabled", "signalContextVersion"
      FROM "Channel"
      WHERE id = ${id}
      FOR UPDATE
    `;
    const existingChannel = existingRows[0];
    if (!existingChannel) {
      throw new AdminChannelError("VALIDATION", `Channel ${id} does not exist`);
    }

    const signalContextChanged = channelSignalContextChanged(existingChannel, data);
    const descriptionChanged = existingChannel.description !== data.description;
    // Turning signal collection off must also clear the channel's derived
    // paper state. The replay only touches enabled channels, so without this
    // cleanup the disabled channel keeps its historical fills forever.
    const signalsDisabledNow = existingChannel.signalsEnabled && !data.signalsEnabled;
    if (signalsDisabledNow) {
      await tx.paperOrder.deleteMany({ where: { channelId: id } });
      await tx.paperSignal.deleteMany({ where: { channelId: id } });
      await tx.paperRejectedSignal.deleteMany({ where: { channelId: id } });
      await tx.paperPosition.deleteMany({ where: { channelId: id } });
      await tx.paperLot.deleteMany({ where: { channelId: id } });
      await tx.paperTrade.deleteMany({ where: { channelId: id } });
      await tx.paperNav.deleteMany({ where: { channelId: id } });
      await tx.paperScore.deleteMany({ where: { channelId: id } });
    }
    const updated = await tx.channel.update({
      where: { id },
      data: {
        ...data,
        ...(descriptionChanged
          ? {
              descriptionSource: "manual",
              descriptionRuleVersion: null,
              descriptionSignalContextVersion: null,
              descriptionGeneratedAt: null,
              descriptionGenerationError: null,
            }
          : {}),
        ...(signalContextChanged
          ? { signalContextVersion: { increment: 1 } }
          : {}),
      },
    });
    const rebuildJob = await enqueuePaperRebuild(tx as Prisma.TransactionClient, {
      channelId: id,
      signalContextVersion: updated.signalContextVersion,
      needsClassification: signalContextChanged,
      reason: signalContextChanged
        ? `channel-identity-changed:${updated.signalContextVersion}`
        : `channel-updated:${updated.signalContextVersion}`,
    });
    return {
      channel: updated,
      signalContextChanged,
      wasListed: existingChannel.isListed,
      rebuildJob,
    };
  });

  // Compensation is an independent side effect. Do it only after the channel
  // update and rebuild request are durable, so its own transaction cannot
  // discard a successful identity change.
  if (result.wasListed && !result.channel.isListed && adminId) {
    try {
      const result = await compensateChannelUnlisting(id, adminId);
      console.log(`[Channel Unlisting] Channel ${id} unlisted. Compensated ${result.affectedUsers} users: refund=${result.totalRefund}, compensation=${result.totalCompensation}`);
    } catch (error) {
      console.error(`[Channel Unlisting] Failed to compensate channel ${id}:`, error);
    }
  }

  return result;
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
