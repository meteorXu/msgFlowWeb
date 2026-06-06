import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { id } = await params;
    const { name, description, icon, feishuChatIds, monthlyCost, weight, isActive, isListed, initTime, category } = await req.json();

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
        isListed: typeof isListed === "boolean" ? isListed : true,
        initTime: initTime || null,
        category: category ?? null,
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
