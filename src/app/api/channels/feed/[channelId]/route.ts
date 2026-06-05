import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canAccessChannel } from "@/lib/channel-access";

// GET /api/channels/feed/[channelId] - Get paginated messages for a channel
export async function GET(req: NextRequest, { params }: { params: Promise<{ channelId: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { channelId } = await params;
    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const pageSize = Math.min(50, Math.max(1, parseInt(searchParams.get("pageSize") || "20")));

    const allowed = await canAccessChannel(session.user.id, channelId, session.user.isVip);
    if (!allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Read lastReadAt when the user has a direct subscription.
    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
      select: { lastReadAt: true },
    });

    // Channel meta for the page header (icon, name, description).
    // Cheap read on a single indexed row — included in the same round trip
    // so the client doesn't need a second fetch.
    const channelPromise = prisma.channel.findUnique({
      where: { id: channelId },
      select: { name: true, icon: true, description: true },
    });

    // Only compute total on the first page; subsequent pages use hasMore from length
    const messagesPromise = prisma.message.findMany({
      where: { channelId },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        imagesList: {
          select: { imageKey: true, ocrText: true },
        },
      },
    });

    const [messages, total, channel] =
      page === 1
        ? await Promise.all([
            messagesPromise,
            prisma.message.count({ where: { channelId } }),
            channelPromise,
          ])
        : [await messagesPromise, null as number | null, await channelPromise];

    const hasMore =
      total !== null ? page * pageSize < total : messages.length === pageSize;

    return NextResponse.json({
      channel: channel
        ? { name: channel.name, icon: channel.icon, description: channel.description }
        : null,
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
      lastReadAt: subscription?.lastReadAt?.toISOString() ?? null,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: total !== null ? Math.ceil(total / pageSize) : null,
        hasMore,
      },
    });
  } catch (error) {
    console.error("Channels/feed error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
