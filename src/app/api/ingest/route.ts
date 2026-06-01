import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization");
  const expectedToken = process.env.INGEST_SECRET;

  if (expectedToken && authHeader !== `Bearer ${expectedToken}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { channelId, messages } = await req.json();

    if (!channelId || !messages || !Array.isArray(messages)) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    let newCount = 0;
    let skipCount = 0;

    for (const msg of messages) {
      if (!msg.feishuMsgId || !msg.content) {
        skipCount++;
        continue;
      }

      try {
        await prisma.message.create({
          data: {
            channelId,
            feishuMsgId: msg.feishuMsgId,
            content: msg.content,
            images: msg.images || null,
            createdAt: msg.createdAt ? new Date(msg.createdAt) : new Date(),
          },
        });
        newCount++;
      } catch (e: any) {
        if (e?.code !== "P2002") {
          console.error("Insert error:", e?.message);
        }
        skipCount++;
      }
    }

    return NextResponse.json({
      success: true,
      newCount,
      skipCount,
      total: messages.length,
    });
  } catch (error) {
    console.error("Ingest error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}