import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [user, history] = await Promise.all([
      prisma.user.findUnique({
        where: { id: session.user.id },
        select: { points: true },
      }),
      prisma.pointsHistory.findMany({
        where: { userId: session.user.id },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          amount: true,
          type: true,
          remark: true,
          createdAt: true,
        },
      }),
    ]);

    return NextResponse.json({
      points: user?.points ?? 0,
      history: history.map((item) => ({
        ...item,
        createdAt: item.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    console.error("Failed to fetch points history:", error);
    return NextResponse.json({ error: "Failed to fetch points history" }, { status: 500 });
  }
}
