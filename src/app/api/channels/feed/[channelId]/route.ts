import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

// GET /api/channels/feed/[channelId] - Get paginated messages for a channel
export async function GET(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { channelId } = await params;
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get("page") || "1");
    const pageSize = parseInt(searchParams.get("pageSize") || "20");

    // Verify user is subscribed to this channel
    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
    });

    if (!subscription) {
      return NextResponse.json({ error: "Not subscribed to this channel" }, { status: 403 });
    }

    // Get messages with pagination
    const [messages, total] = await Promise.all([
      prisma.message.findMany({
        where: { channelId },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          imagesList: true,
        },
      }),
      prisma.message.count({ where: { channelId } }),
    ]);

    // Update lastReadAt when user views a channel
    await prisma.subscription.update({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
      data: { lastReadAt: new Date() },
    });

    return NextResponse.json({
      messages: messages.map((m) => ({
        id: m.id,
        content: m.content,
        images: m.images,
        createdAt: m.createdAt.toISOString(),
        imagesList: m.imagesList.map((img) => ({
          imageKey: img.imageKey,
          ocrText: img.ocrText,
        })),
      })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
        hasMore: page * pageSize < total,
      },
    });
  } catch (error) {
    console.error("Channels/feed error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}