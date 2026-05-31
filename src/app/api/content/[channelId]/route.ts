import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ channelId: string }> }
) {
  const session = await auth();
  if (!session?.user) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { channelId } = await params;

    // Check if user is subscribed to this channel
    const subscription = await prisma.subscription.findUnique({
      where: {
        userId_channelId: {
          userId: session.user.id,
          channelId,
        },
      },
    });

    if (!subscription) {
      return new Response("Not subscribed", { status: 403 });
    }

    // Get messages for this channel
    const searchParams = req.nextUrl.searchParams;
    const page = parseInt(searchParams.get("page") || "1", 10);
    const pageSize = parseInt(searchParams.get("pageSize") || "20", 10);
    const skip = (page - 1) * pageSize;

    const [messages, total] = await Promise.all([
      prisma.message.findMany({
        where: { channelId },
        orderBy: { createdAt: "desc" },
        skip,
        take: pageSize,
        include: {
          imagesList: {
            where: { ocrStatus: "success" },
            select: { imageKey: true, ocrText: true },
          },
        },
      }),
      prisma.message.count({ where: { channelId } }),
    ]);

    // Append OCR text to message content
    const messagesWithOcr = messages.map((msg) => {
      const ocrTexts = msg.imagesList
        .filter((img) => img.ocrText)
        .map((img) => img.ocrText);

      let content = msg.content || "";
      if (ocrTexts.length > 0) {
        const ocrCombined = ocrTexts.join("\n");
        content = content ? `${content}\n${ocrCombined}` : ocrCombined;
      }

      return {
        ...msg,
        content,
        imagesList: undefined, // Don't expose internal structure
      };
    });

    return Response.json({
      messages: messagesWithOcr,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    });
  } catch (error) {
    console.error("Failed to fetch content:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}