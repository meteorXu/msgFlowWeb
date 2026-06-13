import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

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
    const channels = await prisma.channel.findMany({
      orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
    });
    return NextResponse.json(channels);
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
    const { name, description, icon, monthlyCost, weight, isListed, initTime, category } = body;
    const feishuChatIds = normalizeFeishuChatIds(body);
    const normalizedCategory = category === "research" ? "research" : (category || null);

    if (!name || !feishuChatIds) {
      return NextResponse.json({ error: "Name and feishuChatIds are required" }, { status: 400 });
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
