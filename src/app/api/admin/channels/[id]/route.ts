import { NextRequest } from "next/server";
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

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { id } = await params;
    const body = await req.json();
    const { name, description, icon, monthlyCost, weight, isActive, isListed, ocrEnabled, initTime, category } = body;
    const feishuChatIds = normalizeFeishuChatIds(body);
    const normalizedCategory = category === "research" ? "research" : (category ?? null);

    // Input validation
    if (!name || !feishuChatIds) {
      return new Response("Name and feishuChatIds are required", { status: 400 });
    }

    const channel = await prisma.channel.update({
      where: { id },
      data: {
        name,
        description,
        icon,
        feishuChatIds,
        monthlyCost: typeof monthlyCost === "number" ? monthlyCost : 10,
        weight: typeof weight === "number" ? weight : 5,
        isActive: typeof isActive === "boolean" ? isActive : true,
        isListed: normalizedCategory === "research" ? false : (typeof isListed === "boolean" ? isListed : true),
        ocrEnabled: typeof ocrEnabled === "boolean" ? ocrEnabled : true,
        initTime: initTime || null,
        category: normalizedCategory,
      },
    });

    return Response.json(channel);
  } catch (error) {
    console.error("Failed to update channel:", error);
    return new Response("Failed to update", { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { id } = await params;

    await prisma.channel.delete({
      where: { id },
    });

    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to delete channel:", error);
    return new Response("Failed to delete", { status: 500 });
  }
}
