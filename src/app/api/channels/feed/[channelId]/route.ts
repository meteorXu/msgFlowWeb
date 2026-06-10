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
    const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
    const pageSize = Math.min(50, Math.max(1, parseInt(searchParams.get("pageSize") || "20")));
    const includeTotal = searchParams.get("includeTotal") === "1";
    const beforeParam = searchParams.get("before");
    const beforeDate = beforeParam ? new Date(beforeParam) : null;
    const useCursor = beforeDate instanceof Date && !Number.isNaN(beforeDate.getTime());

    const [access] = await prisma.$queryRaw<
      {
        name: string;
        icon: string | null;
        description: string | null;
        lastReadAt: Date | null;
        allowed: boolean;
      }[]
    >`
      SELECT
        c.name,
        c.icon,
        c.description,
        s."lastReadAt",
        (
          (c."isListed" = true AND s.id IS NOT NULL AND (s."expiresAt" IS NULL OR s."expiresAt" > NOW()))
          OR (${session.user.isVip === true} AND c.category = 'research')
        ) AS allowed
      FROM "Channel" c
      LEFT JOIN "Subscription" s
        ON s."userId" = ${session.user.id}
       AND s."channelId" = c.id
      WHERE c.id = ${channelId}
        AND c."isActive" = true
      LIMIT 1
    `;

    if (!access?.allowed) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const messagesPromise = prisma.message.findMany({
      where: useCursor
        ? { channelId, createdAt: { lt: beforeDate } }
        : { channelId },
      orderBy: { createdAt: "desc" },
      skip: useCursor ? 0 : (page - 1) * pageSize,
      take: pageSize + 1,
      select: {
        id: true,
        content: true,
        images: true,
        createdAt: true,
        imagesList: {
          where: { ocrStatus: "success" },
          select: { ocrText: true },
        },
      },
    });

    const [messages, total, channel] =
      includeTotal
        ? await Promise.all([
            messagesPromise,
            prisma.message.count({ where: { channelId } }),
            Promise.resolve(access),
          ])
        : await Promise.all([
            messagesPromise,
            Promise.resolve(null as number | null),
            Promise.resolve(access),
          ]);

    const hasMore =
      total !== null ? page * pageSize < total : messages.length > pageSize;
    const pageMessages = messages.slice(0, pageSize);
    const nextCursor = hasMore
      ? pageMessages.at(-1)?.createdAt.toISOString() ?? null
      : null;

    return NextResponse.json({
      channel: channel
        ? { name: channel.name, icon: channel.icon, description: channel.description }
        : null,
      messages: pageMessages.map((m) => ({
        id: m.id,
        content: [
          m.content,
          ...m.imagesList
            .map((image) => image.ocrText)
            .filter((text): text is string => Boolean(text)),
        ].filter(Boolean).join("\n"),
        images: m.images,
        createdAt: m.createdAt.toISOString(),
        imagesList: [],
      })),
      lastReadAt: channel.lastReadAt?.toISOString() ?? null,
      pagination: {
        page,
        pageSize,
        total,
        totalPages: total !== null ? Math.ceil(total / pageSize) : null,
        hasMore,
        nextCursor,
      },
    });
  } catch (error) {
    console.error("Channels/feed error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
