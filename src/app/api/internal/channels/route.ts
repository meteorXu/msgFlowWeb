import { NextRequest, NextResponse } from "next/server";
import { requireBearerSecret } from "@/lib/bearer-auth";
import { prisma } from "@/lib/db";

export async function GET(req: NextRequest) {
  const authError = requireBearerSecret(req, "INGEST_SECRET");
  if (authError) return authError;

  const channels = await prisma.channel.findMany({
    where: { isActive: true },
    orderBy: [{ weight: "desc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      feishuChatIds: true,
      initTime: true,
      isActive: true,
      isListed: true,
      category: true,
    },
  });

  return NextResponse.json({ channels });
}
