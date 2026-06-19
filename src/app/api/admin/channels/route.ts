import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { parseChatIds } from "@/lib/admin-channel-form";

function normalizeFeishuChatIds(input: {
  feishuChatIds?: string;
  chatId?: string;
  chatGroupName?: string;
  name?: string;
}): string {
  if (typeof input.feishuChatIds === "string" && input.feishuChatIds.trim()) {
    return input.feishuChatIds.trim();
  }
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  if (!chatId) return "";
  return JSON.stringify([
    {
      chat_id: chatId,
      chat_group_name: (input.chatGroupName || input.name || "").trim(),
    },
  ]);
}

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const channels = await prisma.$queryRaw<
      {
        id: string;
        name: string;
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
        createdAt: Date;
        updatedAt: Date;
        subscriberCount: bigint;
        messageCount: bigint;
        latestMessageAt: Date | null;
      }[]
    >`
      SELECT
        c.id,
        c.name,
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

    return NextResponse.json(
      channels.map((channel) => ({
        ...channel,
        subscriberCount: Number(channel.subscriberCount),
        messageCount: Number(channel.messageCount),
        createdAt: channel.createdAt.toISOString(),
        updatedAt: channel.updatedAt.toISOString(),
        latestMessageAt: channel.latestMessageAt?.toISOString() ?? null,
      })),
    );
  } catch (error) {
    console.error("Failed to fetch channels:", error);
    return NextResponse.json({ error: "Failed to fetch" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { name, description, icon, monthlyCost, weight, isListed, ocrEnabled, initTime, category } = body;
    const feishuChatIds = normalizeFeishuChatIds(body);
    const normalizedCategory = category === "research" ? "research" : (category || null);

    if (!name || !feishuChatIds) {
      return NextResponse.json({ error: "Name and feishuChatIds are required" }, { status: 400 });
    }

    // chat_id 重复校验:同一飞书群不允许接入两个频道。chat_id 是长唯一串(oc_...),
    // 用 contains 子串匹配既准又简单;命中则提示修改、不创建。
    const chatIds = parseChatIds(feishuChatIds).map((e) => e.chat_id).filter(Boolean);
    for (const chatId of chatIds) {
      const existing = await prisma.channel.findFirst({
        where: { feishuChatIds: { contains: chatId } },
        select: { id: true, name: true },
      });
      if (existing) {
        return NextResponse.json(
          { error: `chat_id ${chatId} 已被频道「${existing.name}」使用，请修改 Chat ID 后再创建` },
          { status: 409 },
        );
      }
    }

    const channel = await prisma.channel.create({
      data: {
        name,
        description: description || null,
        icon: icon || null,
        feishuChatIds,
        monthlyCost: typeof monthlyCost === "number" ? monthlyCost : 10,
        weight: typeof weight === "number" ? weight : 5,
        isListed: normalizedCategory === "research" ? false : (typeof isListed === "boolean" ? isListed : true),
        ocrEnabled: typeof ocrEnabled === "boolean" ? ocrEnabled : true,
        initTime: initTime || null,
        category: normalizedCategory,
      },
    });

    return NextResponse.json(channel);
  } catch (error) {
    console.error("Failed to create channel:", error);
    return NextResponse.json({ error: "Failed to create" }, { status: 500 });
  }
}
