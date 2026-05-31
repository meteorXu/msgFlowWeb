import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { verifyAdminToken } from "@/lib/admin-auth";

export async function GET() {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const users = await prisma.user.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        subscriptions: { select: { id: true } },
      },
    });

    // Get invited count for each user
    const userIds = users.map((u) => u.id);
    const invitedCounts = await prisma.user.groupBy({
      by: ["invitedBy"],
      where: { invitedBy: { in: userIds } },
      _count: { id: true },
    });
    const invitedCountMap = Object.fromEntries(
      invitedCounts.map((ic) => [ic.invitedBy, ic._count.id])
    );

    const usersWithCounts = users.map((u) => ({
      ...u,
      invitedCount: invitedCountMap[u.id] || 0,
    }));

    return Response.json(usersWithCounts);
  } catch (error) {
    console.error("Failed to fetch users:", error);
    return new Response("Failed to fetch", { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const adminId = await verifyAdminToken();
  if (!adminId) {
    return new Response("Unauthorized", { status: 401 });
  }

  try {
    const { userId, points } = await req.json();

    if (!userId || typeof points !== "number") {
      return new Response("Invalid request", { status: 400 });
    }

    const user = await prisma.user.update({
      where: { id: userId },
      data: { points },
    });

    return Response.json(user);
  } catch (error) {
    console.error("Failed to update user:", error);
    return new Response("Failed to update", { status: 500 });
  }
}