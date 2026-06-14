import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";
import { deleteCache } from "@/lib/cache";
import { normalizeHtmlWhitespace } from "@/lib/text-normalize";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id: channelId } = await params;
    const body = await req.json() as { content?: string };
    const content = normalizeHtmlWhitespace(String(body.content ?? "")).trim();

    if (!content) {
      return NextResponse.json({ error: "Content is required" }, { status: 400 });
    }
    if (content.length > 20_000) {
      return NextResponse.json({ error: "Content is too long" }, { status: 400 });
    }

    const channel = await prisma.channel.findUnique({
      where: { id: channelId },
      select: { id: true, name: true, category: true, isActive: true },
    });
    if (!channel) {
      return NextResponse.json({ error: "Channel not found" }, { status: 404 });
    }

    const now = new Date();
    const message = await prisma.message.create({
      data: {
        channelId,
        feishuMsgId: `manual_${channelId}_${now.getTime()}_${crypto.randomUUID()}`,
        content,
        images: null,
        createdAt: now,
      },
      select: {
        id: true,
        content: true,
        createdAt: true,
      },
    });

    await deleteCache([
      "api:channels:v1",
      "api:channels:research:v1",
      "api:research:sources:v1",
    ]);

    return NextResponse.json({
      success: true,
      channel: {
        id: channel.id,
        name: channel.name,
        category: channel.category,
        isActive: channel.isActive,
      },
      message: {
        id: message.id,
        content: message.content,
        createdAt: message.createdAt.toISOString(),
      },
      createdBy: adminId,
    });
  } catch (error) {
    console.error("Failed to create manual channel message:", error);
    return NextResponse.json({ error: "Failed to create message" }, { status: 500 });
  }
}
