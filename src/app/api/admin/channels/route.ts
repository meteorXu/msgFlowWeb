import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const channels = await prisma.channel.findMany({
      orderBy: { createdAt: "desc" },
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
    const { name, description, icon, feishuChatIds, monthlyCost, initTime } = await req.json();

    if (!name || !feishuChatIds) {
      return NextResponse.json({ error: "Name and feishuChatIds are required" }, { status: 400 });
    }

    const channel = await prisma.channel.create({
      data: {
        name,
        description: description || null,
        icon: icon || null,
        feishuChatIds,
        monthlyCost: monthlyCost || 10,
        initTime: initTime || null,
      },
    });

    return NextResponse.json(channel);
  } catch (error) {
    console.error("Failed to create channel:", error);
    return NextResponse.json({ error: "Failed to create" }, { status: 500 });
  }
}